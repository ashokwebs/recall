/**
 * Works out what changing or deleting one past review does to a problem. Every
 * repository uses this, so mock mode and the real backend give the same result.
 */
import { toLocalIsoDate } from '../lib/dates'
import { inferConfidence, replayReviews } from '../lib/scheduler'
import { RepositoryError, type Confidence, type Problem, type Rating, type ReviewLog } from './repository'

export interface HistoryPlan {
  problem: Problem
  /** The reviews that are left, oldest first, with their new intervals. */
  reviews: ReviewLog[]
}

/** How the first solve felt: the saved choice, or the only one that fits the history. */
export function knownConfidence(problem: Problem, reviews: readonly ReviewLog[]): Confidence | null {
  return problem.initialConfidence ?? inferConfidence(problem, reviews)
}

/**
 * Pass a `newRating` to change the review, or null to delete it. `reviews` is
 * the problem's whole history, oldest first. `chosen` is what the user picked
 * when the first choice isn't known; it never replaces a known one.
 */
export function planHistoryChange(
  problem: Problem,
  reviews: readonly ReviewLog[],
  reviewId: string,
  newRating: Rating | null,
  chosen?: Confidence,
): HistoryPlan {
  if (!reviews.some((review) => review.id === reviewId)) {
    throw new RepositoryError('not-found', 'That review no longer exists. Close the history and open it again.')
  }
  const confidence = knownConfidence(problem, reviews) ?? chosen
  if (!confidence) {
    throw new RepositoryError('validation', 'Choose how the first solve felt: struggled, okay or smooth.')
  }

  const left =
    newRating === null
      ? reviews.filter((review) => review.id !== reviewId)
      : reviews.map((review) => (review.id === reviewId ? { ...review, rating: newRating } : review))
  const { schedule, intervals } = replayReviews(
    confidence,
    problem.solvedOn,
    left.map(({ rating, reviewedAt }) => ({ rating, reviewedOn: toLocalIsoDate(new Date(reviewedAt)) })),
  )

  return {
    problem: { ...problem, ...schedule, lastRating: left.at(-1)?.rating, initialConfidence: confidence },
    reviews: left.map((review, index) => ({ ...review, intervalAfter: intervals[index] ?? review.intervalAfter })),
  }
}
