import type { SupabaseClient } from '@supabase/supabase-js'
import type { ReviewLogRow, UserProblemRow } from '../data/supabaseRepository'
import type { Confidence, Rating } from '../lib/scheduler'

interface SaveHistoryArgs {
  p_problem_id: string
  p_initial_confidence: Confidence
  p_reps: number
  p_interval_days: number
  p_ease: number
  p_due_on: string
  p_last_rating: Rating | null
  p_reviews: Array<Pick<ReviewLogRow, 'id' | 'rating' | 'interval_after'>>
  p_deleted_review_id: string | null
}

/** Minimal in-memory fake of SupabaseClient enforcing user_id RLS, unique (user_id, url), and cascade deletes. */
export function createFakeSupabaseClient(options: { initialUser?: { id: string; email: string } | null; requireConfirm?: boolean } = {}) {
  let idSeq = 0
  const nextId = () => `supa-${++idSeq}`
  const users = new Map<string, { id: string; email: string; password: string }>()
  let currentUser: { id: string; email: string } | null =
    options.initialUser === undefined ? { id: 'user-1', email: 'u1@example.com' } : options.initialUser

  let problems: UserProblemRow[] = []
  let reviews: ReviewLogRow[] = []

  const getValue = (row: Record<string, unknown>, col: string) => row[col]

  function buildProblemsQuery() {
    const filters: Array<(r: UserProblemRow) => boolean> = []
    const orders: Array<{ col: string; ascending: boolean }> = []

    const applyFilters = () =>
      problems.filter((r) => (!currentUser ? false : r.user_id === currentUser.id && filters.every((f) => f(r))))

    const applySort = (rows: UserProblemRow[]) => {
      if (orders.length === 0) return rows
      return [...rows].sort((a, b) => {
        for (const { col, ascending } of orders) {
          const av = String(getValue(a as unknown as Record<string, unknown>, col) ?? '')
          const bv = String(getValue(b as unknown as Record<string, unknown>, col) ?? '')
          const cmp = av.localeCompare(bv)
          if (cmp !== 0) return ascending ? cmp : -cmp
        }
        return 0
      })
    }

    const query = {
      select: () => query,
      eq: (col: string, val: unknown) => {
        filters.push((r) => getValue(r as unknown as Record<string, unknown>, col) === val)
        return query
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orders.push({ col, ascending: opts?.ascending ?? true })
        return query
      },
      maybeSingle: async () => {
        const rows = applySort(applyFilters())
        return { data: rows[0] ? { ...rows[0] } : null, error: null }
      },
      single: async () => {
        const rows = applySort(applyFilters())
        if (!rows[0]) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        return { data: { ...rows[0] }, error: null }
      },
      insert: (row: Omit<UserProblemRow, 'id'>) => {
        const insertChain = {
          select: () => insertChain,
          single: async () => {
            if (!currentUser || row.user_id !== currentUser.id) {
              return { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } }
            }
            if (row.url !== null && problems.some((p) => p.user_id === currentUser?.id && p.url === row.url)) {
              return {
                data: null,
                error: { code: '23505', message: 'duplicate key value violates unique constraint "user_problems_url_uniq"' },
              }
            }
            const created: UserProblemRow = { ...row, id: nextId() }
            problems.push(created)
            return { data: { ...created }, error: null }
          },
        }
        return insertChain
      },
      update: (patch: Partial<UserProblemRow>) => {
        const updateFilters: Array<(r: UserProblemRow) => boolean> = []
        const updateChain = {
          eq: (col: string, val: unknown) => {
            updateFilters.push((r) => getValue(r as unknown as Record<string, unknown>, col) === val)
            return updateChain
          },
          select: () => updateChain,
          single: async () => {
            if (!currentUser) return { data: null, error: { code: '42501', message: 'row-level security' } }
            const idx = problems.findIndex((r) => r.user_id === currentUser?.id && updateFilters.every((f) => f(r)))
            if (idx === -1) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
            const current = problems[idx] as UserProblemRow
            const next = { ...current, ...patch }
            if (
              next.url !== null &&
              problems.some((p) => p.user_id === currentUser?.id && p.id !== current.id && p.url === next.url)
            ) {
              return {
                data: null,
                error: { code: '23505', message: 'duplicate key value violates unique constraint "user_problems_url_uniq"' },
              }
            }
            problems[idx] = next
            return { data: { ...next }, error: null }
          },
        }
        return updateChain
      },
      delete: () => {
        const delFilters: Array<(r: UserProblemRow) => boolean> = []
        const delChain = {
          eq: (col: string, val: unknown) => {
            delFilters.push((r) => getValue(r as unknown as Record<string, unknown>, col) === val)
            return delChain
          },
          select: async () => {
            if (!currentUser) return { data: [], error: null }
            const matched = problems.filter((r) => r.user_id === currentUser?.id && delFilters.every((f) => f(r)))
            const matchedIds = new Set(matched.map((m) => m.id))
            problems = problems.filter((r) => !matchedIds.has(r.id))
            reviews = reviews.filter((rev) => !matchedIds.has(rev.user_problem_id))
            return { data: matched.map((m) => ({ id: m.id })), error: null }
          },
        }
        return delChain
      },
      then: (resolve: (result: { data: UserProblemRow[]; error: null }) => unknown) => {
        return Promise.resolve({ data: applySort(applyFilters()).map((r) => ({ ...r })), error: null }).then(resolve)
      },
    }
    return query
  }

  /** Follows public.save_review_history in supabase/schema.sql. */
  function saveReviewHistory(args: SaveHistoryArgs) {
    const index = problems.findIndex((p) => p.id === args.p_problem_id && p.user_id === currentUser?.id)
    const problem = problems[index]
    if (!problem) return { data: null, error: { code: 'P0002', message: 'Problem not found' } }
    const history = reviews.filter((r) => r.user_problem_id === problem.id)
    const left = history.filter((r) => r.id !== args.p_deleted_review_id)
    const changed = { data: null, error: { code: '55000', message: 'Review history changed' } }
    if (args.p_deleted_review_id !== null && left.length === history.length) return changed
    if (left.length !== args.p_reviews.length || !left.every((r) => args.p_reviews.some((n) => n.id === r.id))) return changed
    reviews = [
      ...reviews.filter((r) => r.user_problem_id !== problem.id),
      ...left.map((r) => ({ ...r, ...args.p_reviews.find((n) => n.id === r.id) })),
    ]
    const saved: UserProblemRow = {
      ...problem,
      initial_confidence: args.p_initial_confidence,
      reps: args.p_reps,
      interval_days: args.p_interval_days,
      ease: args.p_ease,
      due_on: args.p_due_on,
      last_rating: args.p_last_rating,
    }
    problems[index] = saved
    return { data: { ...saved }, error: null }
  }

  function buildReviewsQuery() {
    const filters: Array<(r: ReviewLogRow) => boolean> = []
    const orders: Array<{ col: string; ascending: boolean }> = []

    const query = {
      select: () => query,
      eq: (col: string, val: unknown) => {
        filters.push((r) => getValue(r as unknown as Record<string, unknown>, col) === val)
        return query
      },
      gte: (col: string, val: string) => {
        const sinceMs = Date.parse(val)
        filters.push((r) => Date.parse(String(getValue(r as unknown as Record<string, unknown>, col))) >= sinceMs)
        return query
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orders.push({ col, ascending: opts?.ascending ?? true })
        return query
      },
      insert: async (row: Omit<ReviewLogRow, 'id'>) => {
        if (!currentUser || row.user_id !== currentUser.id) {
          return { error: { code: '42501', message: 'row-level security' } }
        }
        const created: ReviewLogRow = { ...row, id: nextId() }
        reviews.push(created)
        return { error: null }
      },
      then: (resolve: (result: { data: ReviewLogRow[]; error: null }) => unknown) => {
        const rows = reviews
          .filter((r) => (!currentUser ? false : r.user_id === currentUser.id && filters.every((f) => f(r))))
          .sort((a, b) => {
            for (const { col, ascending } of orders) {
              const av = String(getValue(a as unknown as Record<string, unknown>, col) ?? '')
              const bv = String(getValue(b as unknown as Record<string, unknown>, col) ?? '')
              const cmp = av.localeCompare(bv)
              if (cmp !== 0) return ascending ? cmp : -cmp
            }
            return 0
          })
          .map((r) => ({ ...r }))
        return Promise.resolve({ data: rows, error: null }).then(resolve)
      },
    }
    return query
  }

  const client = {
    auth: {
      getSession: async () => ({
        data: { session: currentUser ? { user: { id: currentUser.id, email: currentUser.email } } : null },
        error: null,
      }),
      signUp: async ({ email, password }: { email: string; password: string }) => {
        const key = email.trim().toLowerCase()
        if (users.has(key)) {
          return { data: { user: null, session: null }, error: { code: 'user_already_exists', message: 'User already registered' } }
        }
        const user = { id: nextId(), email: key, password }
        users.set(key, user)
        if (options.requireConfirm) {
          return { data: { user: { id: user.id, email: user.email, identities: [{ id: '1' }] }, session: null }, error: null }
        }
        currentUser = { id: user.id, email: user.email }
        return {
          data: {
            user: { id: user.id, email: user.email, identities: [{ id: '1' }] },
            session: { user: { id: user.id, email: user.email } },
          },
          error: null,
        }
      },
      signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
        const key = email.trim().toLowerCase()
        const user = users.get(key)
        if (!user || user.password !== password) {
          return { data: { user: null, session: null }, error: { code: 'invalid_credentials', message: 'Invalid login credentials' } }
        }
        currentUser = { id: user.id, email: user.email }
        return { data: { user: { id: user.id, email: user.email }, session: { user: { id: user.id, email: user.email } } }, error: null }
      },
      signOut: async () => {
        currentUser = null
        return { error: null }
      },
    },
    from: (table: string) => {
      if (table === 'user_problems') return buildProblemsQuery()
      if (table === 'review_logs') return buildReviewsQuery()
      throw new Error(`Unexpected table: ${table}`)
    },
    rpc: async (name: string, args: SaveHistoryArgs) => {
      if (name !== 'save_review_history') throw new Error(`Unexpected function: ${name}`)
      return saveReviewHistory(args)
    },
  } as unknown as SupabaseClient

  /** Changes a stored row directly, past the client. */
  const patchProblem = (id: string, patch: Partial<UserProblemRow>) => {
    problems = problems.map((row) => (row.id === id ? { ...row, ...patch } : row))
  }

  return { client, patchProblem }
}
