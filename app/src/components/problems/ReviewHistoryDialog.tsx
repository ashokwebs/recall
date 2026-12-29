import { useEffect, useRef, useState } from 'react'
import { repository, type Confidence, type Problem, type Rating, type ReviewLog } from '../../data'
import { knownConfidence } from '../../data/reviewHistory'
import { toLocalIsoDate } from '../../lib/dates'
import { errorMessage } from '../../lib/errors'
import { formatDate, formatInterval } from '../../lib/format'
import { RATING_LABELS, RATINGS } from '../../lib/scheduler'
import { Button, Dialog, Select, SkeletonBlock } from '../ui'
import { ConfidenceOptions } from './ConfidenceOptions'

const ratingOptions = RATINGS.map((value) => ({ value: String(value), label: RATING_LABELS[value] }))

interface Change {
  kind: 'edit' | 'delete'
  review: ReviewLog
  rating: Rating
}

export interface ReviewHistoryDialogProps {
  problem: Problem
  onClose: () => void
  onEdit: (reviewId: string, rating: Rating, confidence?: Confidence) => Promise<unknown>
  onDelete: (reviewId: string, confidence?: Confidence) => Promise<unknown>
}

/**
 * A problem's past reviews, where a mistaken rating can be changed or deleted.
 * Mount it only while open, with a `key` per problem.
 */
export function ReviewHistoryDialog({ problem, onClose, onEdit, onDelete }: ReviewHistoryDialogProps) {
  const [reviews, setReviews] = useState<ReviewLog[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [change, setChange] = useState<Change | null>(null)
  const [confidence, setConfidence] = useState<Confidence | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  // Where focus goes once the inline form closes, because its buttons are gone.
  const focusAfter = useRef<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const problemId = problem.id
  useEffect(() => {
    let active = true
    repository
      .listProblemReviews(problemId)
      .then((list) => {
        if (active) setReviews(list)
      })
      .catch((cause: unknown) => {
        if (active) setLoadError(errorMessage(cause))
      })
    return () => {
      active = false
    }
  }, [problemId])

  useEffect(() => {
    if (change || focusAfter.current === null) return
    const target = listRef.current?.querySelector<HTMLElement>(`[data-edit="${focusAfter.current}"]`)
    ;(target ?? listRef.current)?.focus()
    focusAfter.current = null
  }, [change])

  const askConfidence = reviews !== null && knownConfidence(problem, reviews) === null

  const open = (kind: Change['kind'], review: ReviewLog) => {
    setError(null)
    setChange({ kind, review, rating: review.rating })
  }

  const cancel = () => {
    focusAfter.current = change?.review.id ?? null
    setChange(null)
  }

  const save = async () => {
    if (!change) return
    if (askConfidence && !confidence) {
      setError('Choose how the first solve felt.')
      return
    }
    const chosen = askConfidence ? (confidence ?? undefined) : undefined
    setPending(true)
    setError(null)
    try {
      if (change.kind === 'edit') await onEdit(change.review.id, change.rating, chosen)
      else await onDelete(change.review.id, chosen)
    } catch (cause) {
      setError(errorMessage(cause))
      setPending(false)
      return
    }
    // The change is saved. Later reviews have new intervals too, so read them all again.
    try {
      setReviews(await repository.listProblemReviews(problemId))
    } catch (cause) {
      setReviews(null)
      setLoadError(errorMessage(cause))
    }
    focusAfter.current = change.review.id
    setChange(null)
    setPending(false)
  }

  return (
    <Dialog open onClose={onClose} title="Review history" description={`${problem.title}, solved ${formatDate(problem.solvedOn)}.`}>
      <div ref={listRef} tabIndex={-1} className="flex flex-col gap-3 outline-none">
        {loadError && (
          <p role="alert" className="text-sm text-error">
            {loadError}
          </p>
        )}
        {!reviews && !loadError && <SkeletonBlock rows={2} />}
        {reviews?.length === 0 && <p className="text-sm text-muted">No reviews yet.</p>}
        {reviews && reviews.length > 0 && (
          <ol aria-label="Past reviews" className="flex flex-col">
            {reviews.map((review) => {
              const day = toLocalIsoDate(new Date(review.reviewedAt))
              const label = `${RATING_LABELS[review.rating]} on ${formatDate(day)}`
              const active = change?.review.id === review.id ? change : null
              return (
                <li key={review.id} className="flex flex-col gap-3 border-b border-line py-2 last:border-b-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-col">
                      <span className="text-sm font-medium">{RATING_LABELS[review.rating]}</span>
                      <span className="tabular text-xs text-muted">
                        <time dateTime={day}>{formatDate(day)}</time>
                        {` · next in ${formatInterval(review.intervalAfter)}`}
                      </span>
                    </div>
                    {!active && (
                      <div className="flex items-center">
                        <Button
                          variant="ghost"
                          size="sm"
                          data-edit={review.id}
                          aria-label={`Edit ${label}`}
                          disabled={pending}
                          onClick={() => open('edit', review)}
                        >
                          Edit
                        </Button>
                        <Button variant="ghost" size="sm" aria-label={`Delete ${label}`} disabled={pending} onClick={() => open('delete', review)}>
                          Delete
                        </Button>
                      </div>
                    )}
                  </div>
                  {active && (
                    <form
                      noValidate
                      aria-label={active.kind === 'edit' ? `Edit ${label}` : `Delete ${label}`}
                      onSubmit={(event) => {
                        event.preventDefault()
                        void save()
                      }}
                      className="flex flex-col gap-3 pb-1"
                    >
                      {active.kind === 'edit' ? (
                        <Select
                          label="Rating"
                          options={ratingOptions}
                          value={String(active.rating)}
                          onChange={(event) => setChange({ ...active, rating: Number(event.target.value) as Rating })}
                          autoFocus
                        />
                      ) : (
                        <p className="text-sm">Delete this review? This can’t be undone.</p>
                      )}
                      {askConfidence && (
                        <fieldset className="flex flex-col gap-1.5">
                          <legend className="mb-1.5 text-sm font-medium">How did the first solve feel?</legend>
                          <ConfidenceOptions value={confidence} onChange={setConfidence} />
                          <p className="text-xs text-muted">This wasn’t saved when you logged the problem. It’s needed to rebuild the schedule.</p>
                        </fieldset>
                      )}
                      {error && (
                        <p role="alert" className="text-sm text-error">
                          {error}
                        </p>
                      )}
                      <div className="flex justify-end gap-2">
                        <Button variant="ghost" size="sm" onClick={cancel} disabled={pending} autoFocus={active.kind === 'delete'}>
                          Cancel
                        </Button>
                        <Button
                          type="submit"
                          size="sm"
                          variant={active.kind === 'edit' ? 'primary' : 'danger'}
                          disabled={pending}
                        >
                          {active.kind === 'edit' ? 'Save rating' : 'Delete review'}
                        </Button>
                      </div>
                    </form>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </div>
    </Dialog>
  )
}
