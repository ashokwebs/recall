import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toLocalIsoDate } from '../lib/dates'
import { errorMessage, NetworkError } from '../lib/errors'
import { applyReview, initialSchedule, RATINGS, type Confidence } from '../lib/scheduler'
import { createFakeSupabaseClient } from '../test/fakeSupabaseClient'
import { MockRepository } from './mockRepository'
import { RepositoryError, type NewProblem, type Repository } from './repository'
import { readSupabaseConfig } from './supabaseClient'
import { mapSupabaseError, SupabaseRepository, toProblem, toProblemRow } from './supabaseRepository'

const TODAY = '2026-03-10'
const NOW = new Date('2026-03-10T14:00:00Z')

const mockGetSupabaseClient = vi.fn()
vi.mock('./supabaseClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./supabaseClient')>()
  return {
    ...actual,
    getSupabaseClient: () => mockGetSupabaseClient(),
  }
})

const sampleInput: NewProblem = {
  title: '  Two Sum ',
  url: 'https://leetcode.com/problems/two-sum/',
  platform: 'leetcode',
  topic: 'Arrays',
  difficulty: 'easy',
  notes: 'Hash map',
}

describe.each<{ name: string; create: () => Repository }>([
  {
    name: 'MockRepository',
    create: () => new MockRepository({ seed: false, today: () => TODAY, now: () => NOW }),
  },
  {
    name: 'SupabaseRepository',
    create: () => new SupabaseRepository(createFakeSupabaseClient().client, { today: () => TODAY, now: () => NOW }),
  },
])('Repository shared behaviour: $name', ({ create }) => {
  let repo: Repository

  beforeEach(() => {
    repo = create()
  })

  it.each<Confidence>(['struggled', 'okay', 'smooth'])('adds a problem (%s) matching initialSchedule', async (confidence) => {
    const added = await repo.addProblem(sampleInput, confidence)
    expect(added).toMatchObject({
      title: 'Two Sum',
      url: 'https://leetcode.com/problems/two-sum/',
      platform: 'leetcode',
      topic: 'arrays',
      difficulty: 'easy',
      notes: 'Hash map',
      solvedOn: TODAY,
      ...initialSchedule(confidence, TODAY),
    })
    expect(await repo.listProblems()).toHaveLength(1)
  })

  it.each(RATINGS)('reviews a problem with rating %i matching applyReview and logs the review', async (rating) => {
    const added = await repo.addProblem(sampleInput, 'okay')
    const expected = applyReview(added, rating, TODAY)
    const reviewed = await repo.reviewProblem(added.id, rating)

    expect(reviewed).toMatchObject({
      ...expected,
      lastRating: rating,
    })

    const reviews = await repo.listReviews('2026-03-10')
    expect(reviews).toHaveLength(1)
    expect(reviews[0]).toMatchObject({
      problemId: added.id,
      rating,
      intervalAfter: expected.intervalDays,
      reviewedAt: NOW.toISOString(),
    })
  })

  it('updates editable fields without touching schedule and clears empty optional fields', async () => {
    const added = await repo.addProblem(sampleInput, 'smooth')
    const updated = await repo.updateProblem(added.id, { title: 'Two Sum II', notes: '', difficulty: 'medium' })
    expect(updated).toMatchObject({
      title: 'Two Sum II',
      difficulty: 'medium',
      reps: added.reps,
      intervalDays: added.intervalDays,
      ease: added.ease,
      dueOn: added.dueOn,
    })
    expect(updated.notes).toBeUndefined()
  })

  it('deletes a problem and its reviews, and rejects deleting a missing problem', async () => {
    const added = await repo.addProblem(sampleInput, 'okay')
    await repo.reviewProblem(added.id, 3)
    expect(await repo.listReviews('2000-01-01')).toHaveLength(1)

    await repo.deleteProblem(added.id)
    expect(await repo.listProblems()).toEqual([])
    expect(await repo.listReviews('2000-01-01')).toEqual([])
    await expect(repo.deleteProblem(added.id)).rejects.toMatchObject({ code: 'not-found' })
  })

  it('filters reviews by local calendar date and rejects invalid sinceIso', async () => {
    const added = await repo.addProblem(sampleInput, 'okay')
    await repo.reviewProblem(added.id, 4)
    expect(await repo.listReviews(toLocalIsoDate(NOW))).toHaveLength(1)
    expect(await repo.listReviews('2026-03-11')).toHaveLength(0)
    await expect(repo.listReviews('not-a-date')).rejects.toMatchObject({ code: 'validation' })
  })
})

describe('SupabaseRepository specifics and module boundary', () => {
  it('wires createRepository("supabase") through getSupabaseClient at the module boundary', async () => {
    const { client: fakeClient } = createFakeSupabaseClient()
    mockGetSupabaseClient.mockReturnValue(fakeClient)
    const { createRepository } = await import('./index')
    const repo = createRepository('supabase')
    expect(repo).toBeInstanceOf(SupabaseRepository)
    expect(mockGetSupabaseClient).toHaveBeenCalledTimes(1)
    const session = await repo.getSession()
    expect(session).toEqual({ userId: 'user-1', email: 'u1@example.com' })
  })

  it('throws a clear configuration error naming missing Supabase env variables', () => {
    expect(() => readSupabaseConfig({})).toThrow('VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY')
    expect(() => readSupabaseConfig({ VITE_SUPABASE_URL: 'https://proj.supabase.co' })).toThrow('VITE_SUPABASE_ANON_KEY')
    expect(() => readSupabaseConfig({ VITE_SUPABASE_ANON_KEY: 'anon' })).toThrow('VITE_SUPABASE_URL')
    expect(() => readSupabaseConfig({ VITE_SUPABASE_URL: 'not-a-url', VITE_SUPABASE_ANON_KEY: 'anon' })).toThrow('VITE_SUPABASE_URL')
  })

  it('maps snake_case rows to camelCase Problem and back', () => {
    const schedule = initialSchedule('smooth', '2026-03-10')
    const row = toProblemRow(
      'user-1',
      { title: 'Two Sum', platform: 'leetcode', topic: 'arrays', difficulty: 'easy', url: 'https://leetcode.com/problems/two-sum/' },
      schedule,
      '2026-03-10',
      'smooth',
    )
    expect(row).toEqual({
      user_id: 'user-1',
      title: 'Two Sum',
      url: 'https://leetcode.com/problems/two-sum/',
      platform: 'leetcode',
      topic: 'arrays',
      difficulty: 'easy',
      notes: null,
      sheet_slug: null,
      sheet_item_key: null,
      solved_on: '2026-03-10',
      reps: 0,
      interval_days: 4,
      ease: 2.6,
      due_on: '2026-03-14',
      last_rating: null,
      initial_confidence: 'smooth',
    })

    const problem = toProblem({ ...row, id: 'p-1', ease: '2.60' })
    expect(problem).toEqual({
      id: 'p-1',
      title: 'Two Sum',
      url: 'https://leetcode.com/problems/two-sum/',
      platform: 'leetcode',
      topic: 'arrays',
      difficulty: 'easy',
      notes: undefined,
      sheetSlug: undefined,
      sheetItemKey: undefined,
      solvedOn: '2026-03-10',
      reps: 0,
      intervalDays: 4,
      ease: 2.6,
      dueOn: '2026-03-14',
      lastRating: undefined,
      initialConfidence: 'smooth',
    })
  })

  it('handles email confirmation signup (user returned with null session) and duplicate obfuscation', async () => {
    const { client } = createFakeSupabaseClient({ initialUser: null, requireConfirm: true })
    const repo = new SupabaseRepository(client)
    await repo.signUp('new@example.com', 'password123')
    expect(await repo.getSession()).toBeNull()

    // Simulate Supabase obfuscated duplicate signup (user returned with empty identities)
    const obfuscatedClient = {
      auth: {
        signUp: async () => ({ data: { user: { id: 'u', identities: [] }, session: null }, error: null }),
      },
    } as unknown as SupabaseClient
    const repo2 = new SupabaseRepository(obfuscatedClient)
    await expect(repo2.signUp('dup@example.com', 'password123')).rejects.toMatchObject({ code: 'duplicate' })
  })

  it('rejects duplicate URLs via Postgres 23505', async () => {
    const repo = new SupabaseRepository(createFakeSupabaseClient().client, { today: () => TODAY, now: () => NOW })
    await repo.addProblem(sampleInput, 'okay')
    await expect(repo.addProblem({ ...sampleInput, title: 'Copy' }, 'okay')).rejects.toMatchObject({ code: 'duplicate' })
  })
})

describe('mapSupabaseError', () => {
  const cases: Array<{ name: string; input: unknown; expectedCode?: RepositoryError['code']; match: RegExp }> = [
    {
      name: 'wrong password / invalid credentials',
      input: { code: 'invalid_credentials', message: 'Invalid login credentials' },
      expectedCode: 'auth',
      match: /don’t match.*try again/i,
    },
    {
      name: 'email already registered',
      input: { code: 'user_already_exists', message: 'User already registered' },
      expectedCode: 'duplicate',
      match: /already exists.*log in/i,
    },
    {
      name: 'email not confirmed',
      input: { code: 'email_not_confirmed', message: 'Email not confirmed' },
      expectedCode: 'auth',
      match: /confirm your email/i,
    },
    {
      name: 'network failure (TypeError)',
      input: new TypeError('Failed to fetch'),
      match: /connection.*try again/i,
    },
    {
      name: 'network failure (AuthRetryableFetchError)',
      input: { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 },
      match: /connection.*try again/i,
    },
    {
      name: 'rate limit',
      input: { code: 'over_request_rate_limit', status: 429, message: 'Too many requests' },
      expectedCode: 'auth',
      match: /wait a minute/i,
    },
    {
      name: 'duplicate URL constraint',
      input: { code: '23505', message: 'duplicate key value violates unique constraint "user_problems_url_uniq"' },
      expectedCode: 'duplicate',
      match: /already logged this link/i,
    },
    {
      name: 'expired session / unauthorized',
      input: { code: 'PGRST301', status: 401, message: 'JWT expired' },
      expectedCode: 'auth',
      match: /session expired/i,
    },
    {
      name: 'row not found',
      input: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
      expectedCode: 'not-found',
      match: /no longer exists/i,
    },
    {
      name: 'review history on a missing problem',
      input: { code: 'P0002', message: 'Problem not found' },
      expectedCode: 'not-found',
      match: /no longer exists/i,
    },
    {
      name: 'review history that changed in between',
      input: { code: '55000', message: 'Review history changed' },
      expectedCode: 'not-found',
      match: /changed somewhere else/i,
    },
    {
      name: 'missing database function (migration not run)',
      input: { code: 'PGRST202', message: 'Could not find the function public.save_review_history in the schema cache' },
      expectedCode: 'validation',
      match: /supabase\/migrations/i,
    },
    {
      name: 'missing column (migration not run)',
      input: { code: 'PGRST204', message: "Could not find the 'initial_confidence' column of 'user_problems' in the schema cache" },
      expectedCode: 'validation',
      match: /supabase\/migrations/i,
    },
  ]

  it.each(cases)('maps $name to a clear, non-apologetic message', ({ input, expectedCode, match }) => {
    const mapped = mapSupabaseError(input)
    expect(mapped.message).toMatch(match)
    expect(mapped.message).not.toMatch(/sorry|apolog|oops/i)
    expect(errorMessage(mapped)).toBe(mapped.message)
    if (expectedCode) {
      expect(mapped).toBeInstanceOf(RepositoryError)
      expect((mapped as RepositoryError).code).toBe(expectedCode)
    } else {
      expect(mapped).toBeInstanceOf(NetworkError)
    }
  })
})
