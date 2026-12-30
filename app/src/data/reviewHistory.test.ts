import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, toLocalIsoDate, type IsoDate } from '../lib/dates'
import { replayReviews, type Confidence, type Rating } from '../lib/scheduler'
import { MockRepository } from './mockRepository'
import type { NewProblem, Problem, Repository, ReviewLog } from './repository'
import { knownConfidence, planHistoryChange } from './reviewHistory'
import { SupabaseRepository } from './supabaseRepository'
import { createFakeSupabaseClient } from '../test/fakeSupabaseClient'

const SOLVED: IsoDate = '2026-03-01'
const input: NewProblem = { title: 'Two Sum', platform: 'leetcode', difficulty: 'easy', solvedOn: SOLVED }

/** The clock both repositories read. Tests move it to the day of each review. */
let clock = new Date()
const options = { now: () => clock, today: () => toLocalIsoDate(clock) }

/** Just after local midnight, when the UTC date is still the day before. */
function goTo(date: IsoDate) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  clock = new Date(y, m - 1, d, 0, 30)
}

describe.each<{ name: string; create: () => { repo: Repository; forgetConfidence: (id: string) => void } }>([
  {
    name: 'MockRepository',
    create: () => {
      const repo = new MockRepository({ seed: false, ...options })
      const rows = (repo as unknown as { problems: Map<string, { problem: Problem }> }).problems
      return {
        repo,
        forgetConfidence: (id) => {
          const row = rows.get(id)
          if (row) row.problem = { ...row.problem, initialConfidence: undefined }
        },
      }
    },
  },
  {
    name: 'SupabaseRepository',
    create: () => {
      const { client, patchProblem } = createFakeSupabaseClient()
      return {
        repo: new SupabaseRepository(client, options),
        forgetConfidence: (id) => patchProblem(id, { initial_confidence: null }),
      }
    },
  },
])('Editing review history: $name', ({ create }) => {
  let repo: Repository
  let forgetConfidence: (id: string) => void

  beforeEach(() => {
    goTo(SOLVED)
    ;({ repo, forgetConfidence } = create())
  })

  /** Logs a problem and reviews it, each review `late` days after it was due. */
  async function withReviews(ratings: Rating[], confidence: Confidence = 'okay', late = 0) {
    goTo(SOLVED)
    let problem = await repo.addProblem(input, confidence)
    for (const rating of ratings) {
      goTo(addDays(problem.dueOn, late))
      problem = await repo.reviewProblem(problem.id, rating)
    }
    return { problem, reviews: await repo.listProblemReviews(problem.id) }
  }

  /** The saved problem and history must equal a replay of `ratings` on the days they happened. */
  async function expectReplayOf(saved: Problem, confidence: Confidence, kept: ReviewLog[], ratings: Rating[]) {
    const days = kept.map((review) => toLocalIsoDate(new Date(review.reviewedAt)))
    const { schedule, intervals } = replayReviews(confidence, SOLVED, ratings.map((rating, i) => ({ rating, reviewedOn: days[i] ?? '' })))
    expect(saved).toMatchObject({ ...schedule, initialConfidence: confidence })
    expect(saved.lastRating).toBe(ratings.at(-1))
    expect(await repo.listProblems()).toEqual([saved])
    expect(await repo.listProblemReviews(saved.id)).toEqual(
      kept.map((review, i) => ({ ...review, rating: ratings[i], intervalAfter: intervals[i] })),
    )
  }

  it.each([
    ['first', 0, [1, 4]],
    ['middle', 1, [3, 4]],
    ['last', 2, [3, 1]],
  ] as [string, number, Rating[]][])('deletes the %s review and replays the rest', async (_, index, left) => {
    const { problem, reviews } = await withReviews([3, 1, 4])
    goTo('2026-06-01')
    const saved = await repo.deleteReview(problem.id, reviews[index]?.id ?? '')
    await expectReplayOf(saved, 'okay', reviews.filter((_review, i) => i !== index), left)
  })

  it('goes back to the first schedule when the only review is deleted', async () => {
    const { problem, reviews } = await withReviews([1], 'smooth')
    goTo('2026-06-01')
    const saved = await repo.deleteReview(problem.id, reviews[0]?.id ?? '')
    expect(saved).toMatchObject({ reps: 0, intervalDays: 4, ease: 2.6, dueOn: '2026-03-05' })
    expect(saved.lastRating).toBeUndefined()
    expect(await repo.listProblemReviews(problem.id)).toEqual([])
  })

  it('changes a rating and updates every later interval', async () => {
    const { problem, reviews } = await withReviews([1, 3, 3])
    const saved = await repo.editReview(problem.id, reviews[0]?.id ?? '', 4)
    await expectReplayOf(saved, 'okay', reviews, [4, 3, 3])
    const after = await repo.listProblemReviews(problem.id)
    expect(after.map((r) => r.intervalAfter)).not.toEqual(reviews.map((r) => r.intervalAfter))
  })

  it('keeps late reviews on the day they happened', async () => {
    const { problem, reviews } = await withReviews([3, 1], 'okay', 6)
    // Solved 1 March, due the 3rd, reviewed the 9th.
    const saved = await repo.deleteReview(problem.id, reviews[1]?.id ?? '')
    expect(saved).toMatchObject({ intervalDays: 5, dueOn: '2026-03-14' })
  })

  it('undoing a mistake gives the same result as never making it', async () => {
    const { problem: expected } = await withReviews([3])
    await repo.deleteProblem(expected.id)
    const { problem, reviews } = await withReviews([1])
    const saved = await repo.editReview(problem.id, reviews[0]?.id ?? '', 3)
    expect({ ...saved, id: '' }).toEqual({ ...expected, id: '' })
  })

  it('works out the first choice for an older problem, and saves it', async () => {
    const { problem, reviews } = await withReviews([3, 1], 'struggled')
    forgetConfidence(problem.id)
    const saved = await repo.editReview(problem.id, reviews[1]?.id ?? '', 3)
    await expectReplayOf(saved, 'struggled', reviews, [3, 3])
  })

  it('asks when an older problem’s first choice isn’t clear, then saves the answer', async () => {
    const ratings: Rating[] = [1, 1, 1, 1, 1, 1, 1]
    const { problem, reviews } = await withReviews(ratings)
    forgetConfidence(problem.id)
    const [before] = await repo.listProblems()
    await expect(repo.deleteReview(problem.id, reviews[0]?.id ?? '')).rejects.toMatchObject({ code: 'validation' })
    expect(await repo.listProblems()).toEqual([before])
    expect(await repo.listProblemReviews(problem.id)).toEqual(reviews)

    const saved = await repo.deleteReview(problem.id, reviews[0]?.id ?? '', 'smooth')
    await expectReplayOf(saved, 'smooth', reviews.slice(1), ratings.slice(1))
  })

  it('never replaces a choice that is known', async () => {
    const { problem, reviews } = await withReviews([3])
    const saved = await repo.editReview(problem.id, reviews[0]?.id ?? '', 4, 'struggled')
    expect(saved.initialConfidence).toBe('okay')
  })

  it('leaves other problems alone', async () => {
    const { problem, reviews } = await withReviews([3, 3])
    goTo(SOLVED)
    const other = await repo.reviewProblem((await repo.addProblem({ ...input, title: 'Other' }, 'okay')).id, 2)
    const otherReviews = await repo.listProblemReviews(other.id)
    await repo.deleteReview(problem.id, reviews[0]?.id ?? '')
    expect((await repo.listProblems()).find((p) => p.id === other.id)).toEqual(other)
    expect(await repo.listProblemReviews(other.id)).toEqual(otherReviews)
    // A review can only be changed through its own problem.
    await expect(repo.deleteReview(problem.id, otherReviews[0]?.id ?? '')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('rejects a missing problem, a missing review and invalid values', async () => {
    const { problem, reviews } = await withReviews([3])
    const id = reviews[0]?.id ?? ''
    await expect(repo.listProblemReviews('nope')).rejects.toMatchObject({ code: 'not-found' })
    await expect(repo.deleteReview('nope', id)).rejects.toMatchObject({ code: 'not-found' })
    await expect(repo.deleteReview(problem.id, 'nope')).rejects.toMatchObject({ code: 'not-found' })
    await expect(repo.editReview(problem.id, id, 7 as Rating)).rejects.toMatchObject({ code: 'validation' })
    await expect(repo.editReview(problem.id, id, 3, 'fine' as Confidence)).rejects.toMatchObject({ code: 'validation' })
  })
})

describe('SupabaseRepository when the history changes in between', () => {
  it('saves nothing if a review was added after the history was read', async () => {
    goTo(SOLVED)
    const { client } = createFakeSupabaseClient()
    const repo = new SupabaseRepository(client, options)
    const problem = await repo.addProblem(input, 'okay')
    await repo.reviewProblem(problem.id, 3)
    const [first] = await repo.listProblemReviews(problem.id)
    const rpc = client.rpc.bind(client)
    let reviewed: Problem | undefined
    client.rpc = (async (...args: Parameters<typeof rpc>) => {
      reviewed = await repo.reviewProblem(problem.id, 4)
      return rpc(...args)
    }) as unknown as typeof client.rpc
    await expect(repo.deleteReview(problem.id, first?.id ?? '')).rejects.toThrow('This review history changed somewhere else.')
    expect(await repo.listProblems()).toEqual([reviewed])
    expect(await repo.listProblemReviews(problem.id)).toHaveLength(2)
  })
})

describe('demo data', () => {
  it('has a first choice that matches every seeded history', async () => {
    const repo = new MockRepository()
    for (const problem of await repo.listProblems()) {
      const reviews = await repo.listProblemReviews(problem.id)
      expect(knownConfidence({ ...problem, initialConfidence: undefined }, reviews)).toBe(problem.initialConfidence)
      // Setting a rating to what it already is must change nothing.
      const first = reviews[0]
      if (first) expect(planHistoryChange(problem, reviews, first.id, first.rating)).toEqual({ problem, reviews })
    }
  })
})
