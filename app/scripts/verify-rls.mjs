import { createClient } from '@supabase/supabase-js'
import { pathToFileURL } from 'node:url'

const REQUIRED_ENV_VARS = [
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_ANON_KEY',
  'RLS_USER_A_EMAIL',
  'RLS_USER_A_PASSWORD',
  'RLS_USER_B_EMAIL',
  'RLS_USER_B_PASSWORD',
]

// Postgres "insufficient_privilege": what a row-level security rejection returns.
const RLS_DENIED = '42501'

// "no_data_found": save_review_history raises it when the problem isn't the caller's.
const NOT_OWN_PROBLEM = 'P0002'

/**
 * Checks that all required environment variables are non-empty.
 * Returns the list of missing variable names without ever returning their values.
 */
export function getMissingEnvVars(env = process.env) {
  return REQUIRED_ENV_VARS.filter((name) => !env[name] || !String(env[name]).trim())
}

/**
 * Formats a single check result line.
 */
export function formatCheckResult(label, passed, detail = '') {
  const status = passed ? 'PASS' : 'FAIL'
  return detail ? `${status}: ${label} (${detail})` : `${status}: ${label}`
}

/**
 * Returns true only when every check in the list passed.
 */
export function allChecksPassed(results) {
  return results.length > 0 && results.every((r) => r.passed === true)
}

function makeClient(url, anonKey) {
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

async function main() {
  console.warn('WARNING: Run this script only against a dedicated test Supabase project, never production.')

  const env = process.env
  const missing = getMissingEnvVars(env)
  if (missing.length > 0) {
    console.error(`FAIL: Missing required environment variables: ${missing.join(', ')}`)
    process.exit(1)
  }

  const client = () => makeClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY)
  const clientA = client()
  const clientB = client()
  const anonClient = client()

  const results = []
  const record = (label, passed, detail = '') => {
    results.push({ label, passed })
    console.log(formatCheckResult(label, passed, detail))
  }

  const signIn = async (supabase, name, email, password) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error || !data.user) {
      record(`User ${name} sign-in`, false, error?.message ?? 'no user returned')
      return null
    }
    return data.user.id
  }

  const problemRow = (userId, title) => ({
    user_id: userId,
    title,
    platform: 'leetcode',
    topic: 'arrays',
    difficulty: 'easy',
  })
  const logRow = (userId, problemId) => ({
    user_id: userId,
    user_problem_id: problemId,
    rating: 3,
    interval_after: 1,
  })

  const historyArgs = (problemId, logId, rating) => ({
    p_problem_id: problemId,
    p_initial_confidence: 'okay',
    p_reps: 1,
    p_interval_days: 5,
    p_ease: 2.5,
    p_due_on: '2030-01-01',
    p_last_rating: rating,
    p_reviews: [{ id: logId, rating, interval_after: 5 }],
    p_deleted_review_id: null,
  })

  let problemId = null

  try {
    const userAId = await signIn(clientA, 'A', env.RLS_USER_A_EMAIL, env.RLS_USER_A_PASSWORD)
    if (!userAId) return
    const userBId = await signIn(clientB, 'B', env.RLS_USER_B_EMAIL, env.RLS_USER_B_PASSWORD)
    if (!userBId) return
    if (userAId === userBId) {
      record('Test accounts are different', false, 'A and B are the same user')
      return
    }

    // (a) A inserts a problem and a review log, and can read both.
    const problem = await clientA
      .from('user_problems')
      .insert(problemRow(userAId, 'RLS verify test problem'))
      .select('id')
      .single()
    if (problem.error) {
      record('(a) User A insert and read', false, problem.error.message)
      return
    }
    problemId = problem.data.id

    const log = await clientA.from('review_logs').insert(logRow(userAId, problemId)).select('id').single()
    if (log.error) {
      record('(a) User A insert and read', false, log.error.message)
      return
    }

    const readProblem = () => clientA.from('user_problems').select('title').eq('id', problemId)
    const readLog = () => clientA.from('review_logs').select('rating').eq('id', log.data.id)
    const ownProblem = await readProblem()
    const ownLog = await readLog()
    record('(a) User A insert and read', ownProblem.data?.length === 1 && ownLog.data?.length === 1)

    // (b) B sees none of A's rows.
    const bProblems = await clientB.from('user_problems').select('id').eq('id', problemId)
    const bLogs = await clientB.from('review_logs').select('id').eq('id', log.data.id)
    record(
      '(b) User B cannot read User A rows',
      !bProblems.error && !bLogs.error && bProblems.data.length === 0 && bLogs.data.length === 0,
    )

    // (c) B's updates and deletes change nothing. Confirmed by reading back as A.
    await clientB.from('user_problems').update({ title: 'Tampered' }).eq('id', problemId)
    await clientB.from('review_logs').update({ rating: 1 }).eq('id', log.data.id)
    await clientB.from('review_logs').delete().eq('id', log.data.id)
    await clientB.from('user_problems').delete().eq('id', problemId)
    const afterProblem = await readProblem()
    const afterLog = await readLog()
    record(
      '(c) User B cannot update or delete User A rows',
      afterProblem.data?.[0]?.title === 'RLS verify test problem' && afterLog.data?.[0]?.rating === 3,
    )

    // (d) B cannot insert rows as A, or attach a review to A's problem.
    const spoof = await clientB.from('user_problems').insert(problemRow(userAId, 'Spoofed problem'))
    record('(d) User B insert as User A is rejected', spoof.error?.code === RLS_DENIED, spoof.error?.code)
    const attach = await clientB.from('review_logs').insert(logRow(userBId, problemId))
    record('(d) User B review on User A problem is rejected', attach.error?.code === RLS_DENIED, attach.error?.code)

    // (e) With no session, nothing is readable.
    const anonProblems = await anonClient.from('user_problems').select('id').eq('id', problemId)
    const anonLogs = await anonClient.from('review_logs').select('id').eq('id', log.data.id)
    const hidden = (r) => r.error?.code === RLS_DENIED || (!r.error && r.data.length === 0)
    record('(e) Signed-out reads return nothing', hidden(anonProblems) && hidden(anonLogs))

    // (f) save_review_history works on A's own problem, and only for A.
    const saved = await clientA.rpc('save_review_history', historyArgs(problemId, log.data.id, 4))
    const savedLog = await readLog()
    record(
      '(f) User A can save review history',
      !saved.error && saved.data?.due_on === '2030-01-01' && savedLog.data?.[0]?.rating === 4,
      saved.error?.message,
    )
    const bSave = await clientB.rpc('save_review_history', historyArgs(problemId, log.data.id, 1))
    record('(f) User B saving User A history is rejected', bSave.error?.code === NOT_OWN_PROBLEM, bSave.error?.code)
    const bDelete = await clientB.rpc('save_review_history', {
      ...historyArgs(problemId, log.data.id, 1),
      p_reviews: [],
      p_deleted_review_id: log.data.id,
    })
    record('(f) User B deleting from User A history is rejected', bDelete.error?.code === NOT_OWN_PROBLEM, bDelete.error?.code)
    const anonSave = await anonClient.rpc('save_review_history', historyArgs(problemId, log.data.id, 1))
    record('(f) Signed-out history save is rejected', anonSave.error?.code === RLS_DENIED, anonSave.error?.code)
    const keptProblem = await clientA.from('user_problems').select('last_rating').eq('id', problemId)
    const keptLog = await readLog()
    record(
      '(f) Rejected saves change nothing',
      keptProblem.data?.[0]?.last_rating === 4 && keptLog.data?.[0]?.rating === 4,
    )
  } finally {
    // (g) Deleting the problem also deletes its review logs (on delete cascade).
    let cleanupOk = true
    if (problemId) {
      const removed = await clientA.from('user_problems').delete().eq('id', problemId)
      cleanupOk = !removed.error
    }
    record('(g) Cleanup test rows', cleanupOk)
    process.exitCode = allChecksPassed(results) ? 0 : 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('FAIL: Unexpected error:', err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
}
