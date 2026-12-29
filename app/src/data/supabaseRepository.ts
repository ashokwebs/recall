/**
 * Supabase implementation of the Repository interface against supabase/schema.sql.
 * Scheduling uses the same pure functions as MockRepository, computed with the
 * user's local calendar date before writing to Postgres.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { isIsoDate, toLocalIsoDate, type IsoDate } from '../lib/dates'
import { NetworkError } from '../lib/errors'
import { applyReview, initialSchedule, type ScheduleState } from '../lib/scheduler'
import {
  RepositoryError,
  type Confidence,
  type Difficulty,
  type NewProblem,
  type Platform,
  type Problem,
  type ProblemPatch,
  type Rating,
  type Repository,
  type ReviewLog,
  type Session,
} from './repository'
import { planHistoryChange } from './reviewHistory'
import { DEFAULT_TOPIC, validateConfidence, validateCredentials, validateNewProblem, validateRating } from './validation'

export interface SupabaseRepositoryOptions {
  /** The user's local calendar date. Injectable for tests. */
  today?: () => IsoDate
  /** The current moment, used for review timestamps. */
  now?: () => Date
}

export interface UserProblemRow {
  id: string
  user_id: string
  title: string
  url: string | null
  platform: Platform
  topic: string
  difficulty: Difficulty
  notes: string | null
  sheet_slug: string | null
  sheet_item_key: string | null
  solved_on: string
  reps: number
  interval_days: number
  ease: number | string
  due_on: string
  last_rating: Rating | null
  initial_confidence: Confidence | null
}

export interface ReviewLogRow {
  id: string
  user_id: string
  user_problem_id: string
  rating: Rating
  interval_after: number
  reviewed_at: string
}

/** Maps a snake_case `user_problems` row to the camelCase `Problem` model. */
export function toProblem(row: UserProblemRow): Problem {
  return {
    id: row.id,
    title: row.title,
    url: row.url ?? undefined,
    platform: row.platform,
    topic: row.topic,
    difficulty: row.difficulty,
    notes: row.notes ?? undefined,
    sheetSlug: row.sheet_slug ?? undefined,
    sheetItemKey: row.sheet_item_key ?? undefined,
    solvedOn: row.solved_on,
    reps: row.reps,
    intervalDays: row.interval_days,
    ease: Number(row.ease),
    dueOn: row.due_on,
    lastRating: row.last_rating ?? undefined,
    initialConfidence: row.initial_confidence ?? undefined,
  }
}

/** Maps a validated `NewProblem` and computed schedule to a `user_problems` insert row. */
export function toProblemRow(
  userId: string,
  input: NewProblem,
  schedule: ScheduleState,
  solvedOn: IsoDate,
  confidence: Confidence,
): Omit<UserProblemRow, 'id'> {
  return {
    user_id: userId,
    title: input.title,
    url: input.url ?? null,
    platform: input.platform,
    topic: input.topic ?? DEFAULT_TOPIC,
    difficulty: input.difficulty,
    notes: input.notes ?? null,
    sheet_slug: input.sheetSlug ?? null,
    sheet_item_key: input.sheetItemKey ?? null,
    solved_on: solvedOn,
    reps: schedule.reps,
    interval_days: schedule.intervalDays,
    ease: schedule.ease,
    due_on: schedule.dueOn,
    last_rating: null,
    initial_confidence: confidence,
  }
}

function toReviewLog(row: ReviewLogRow): ReviewLog {
  return {
    id: row.id,
    problemId: row.user_problem_id,
    rating: row.rating,
    intervalAfter: row.interval_after,
    reviewedAt: row.reviewed_at,
  }
}

function parseSinceTimestamp(value: string): string {
  if (isIsoDate(value)) {
    const [y, m, d] = value.split('-').map(Number) as [number, number, number]
    return new Date(y, m - 1, d).toISOString()
  }
  const ms = Date.parse(value)
  if (Number.isNaN(ms)) throw new RepositoryError('validation', 'Use a date or timestamp like 2026-01-31.')
  return new Date(ms).toISOString()
}

function definedOnly<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as Partial<T>
}

interface SupabaseLikeError {
  code?: string
  message?: string
  details?: string
  status?: number
  name?: string
}

/** Converts Supabase Auth / PostgREST / network errors into clear user-facing errors. */
export function mapSupabaseError(error: unknown): Error {
  if (error instanceof RepositoryError || error instanceof NetworkError) return error

  const err = (typeof error === 'object' && error !== null ? error : {}) as SupabaseLikeError
  const code = err.code ?? ''
  const message = err.message ?? (error instanceof Error ? error.message : '')
  const details = err.details ?? ''
  const status = err.status

  if (
    error instanceof TypeError ||
    err.name === 'AuthRetryableFetchError' ||
    status === 0 ||
    /failed to fetch|network\s?error|network request failed|fetch failed|load failed/i.test(message)
  ) {
    return new NetworkError('Couldn’t reach the server. Check your internet connection and try again.')
  }

  if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) {
    return new RepositoryError('auth', 'That email and password don’t match. Check them and try again.')
  }

  if (code === 'email_not_confirmed' || /email not confirmed/i.test(message)) {
    return new RepositoryError('auth', 'Confirm your email first. Open the link in your inbox, then log in.')
  }

  if (code === 'user_already_exists' || code === 'email_exists' || /already registered|already exists/i.test(message)) {
    return new RepositoryError('duplicate', 'An account with this email already exists. Log in instead.')
  }

  if (code === 'weak_password' || /password.*(at least|weak|short|character)/i.test(message)) {
    return new RepositoryError('validation', 'Use a password with at least 8 characters.')
  }

  if (code === 'validation_failed' || /invalid email|unable to validate email/i.test(message)) {
    return new RepositoryError('validation', 'Enter a valid email address, like you@example.com.')
  }

  if (
    code === 'over_request_rate_limit' ||
    code === 'over_email_send_rate_limit' ||
    status === 429 ||
    /rate limit|too many requests|for security purposes/i.test(message)
  ) {
    return new RepositoryError('auth', 'Too many attempts right now. Wait a minute and try again.')
  }

  if (code === 'signup_disabled' || /signups not allowed/i.test(message)) {
    return new RepositoryError('auth', 'New signups are turned off on this project. Check Supabase Auth settings.')
  }

  if (
    code === 'session_not_found' ||
    code === 'bad_jwt' ||
    code === 'PGRST301' ||
    status === 401 ||
    /jwt expired|invalid jwt|auth session missing/i.test(message)
  ) {
    return new RepositoryError('auth', 'Your session expired. Log in again to continue.')
  }

  if (code === '23505' || /duplicate key value violates unique constraint/i.test(message)) {
    if (/url|user_problems_url_uniq/i.test(`${message} ${details}`)) {
      return new RepositoryError('duplicate', 'You already logged this link. Edit that problem instead.')
    }
    return new RepositoryError('duplicate', 'That item already exists. Refresh the list and check.')
  }

  // P0002 is raised by save_review_history when the problem isn't the user's.
  if (code === 'PGRST116' || code === 'P0002') {
    return new RepositoryError('not-found', 'That problem no longer exists. Refresh the list.')
  }

  // 55000 is raised by save_review_history when the history changed since it was read.
  if (code === '55000') {
    return new RepositoryError('not-found', 'This review history changed somewhere else. Close it and open it again.')
  }

  // The API doesn't know a function (PGRST202) or a column (PGRST204): a migration hasn't been run.
  if (code === 'PGRST202' || code === 'PGRST204') {
    return new RepositoryError('validation', 'The database needs an update. Run the files in supabase/migrations, then try again.')
  }

  if (code === '42501' || status === 403 || /row-level security|permission denied/i.test(message)) {
    return new RepositoryError('auth', 'You don’t have permission to access that item. Log in again and try.')
  }

  if (code === '23514' || code === '23502' || code === '22P02' || code === '22003') {
    return new RepositoryError('validation', 'Some fields aren’t valid. Check your input and try again.')
  }

  return new NetworkError('Something went wrong on the server. Wait a moment and try again.')
}

export class SupabaseRepository implements Repository {
  private readonly client: SupabaseClient
  private readonly today: () => IsoDate
  private readonly now: () => Date

  constructor(client: SupabaseClient, options: SupabaseRepositoryOptions = {}) {
    this.client = client
    this.now = options.now ?? (() => new Date())
    this.today = options.today ?? (() => toLocalIsoDate(this.now()))
  }

  async getSession(): Promise<Session | null> {
    const { data, error } = await this.client.auth.getSession()
    if (error) throw mapSupabaseError(error)
    const user = data.session?.user
    if (!user) return null
    return { userId: user.id, email: user.email ?? '' }
  }

  async signUp(email: string, password: string): Promise<void> {
    validateCredentials(email, password)
    const { data, error } = await this.client.auth.signUp({
      email: email.trim(),
      password,
    })
    if (error) throw mapSupabaseError(error)
    // With email confirmation enabled, Supabase returns an existing user with empty identities instead of an error.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new RepositoryError('duplicate', 'An account with this email already exists. Log in instead.')
    }
  }

  async signIn(email: string, password: string): Promise<void> {
    if (!email.trim() || !password) {
      throw new RepositoryError('validation', 'Enter your email and password.')
    }
    const { error } = await this.client.auth.signInWithPassword({
      email: email.trim(),
      password,
    })
    if (error) throw mapSupabaseError(error)
  }

  async signOut(): Promise<void> {
    const { error } = await this.client.auth.signOut()
    if (error) throw mapSupabaseError(error)
  }

  async listProblems(): Promise<Problem[]> {
    await this.requireUserId()
    const { data, error } = await this.client
      .from('user_problems')
      .select('*')
      .order('due_on', { ascending: true })
      .order('title', { ascending: true })
    if (error) throw mapSupabaseError(error)
    return ((data ?? []) as UserProblemRow[])
      .map(toProblem)
      .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title))
  }

  async addProblem(input: NewProblem, confidence: Confidence): Promise<Problem> {
    const userId = await this.requireUserId()
    validateConfidence(confidence)
    const clean = validateNewProblem(input)
    const solvedOn = clean.solvedOn ?? this.today()
    const schedule = initialSchedule(confidence, solvedOn)

    const { data, error } = await this.client
      .from('user_problems')
      .insert(toProblemRow(userId, clean, schedule, solvedOn, confidence))
      .select('*')
      .single()
    if (error) throw mapSupabaseError(error)
    return toProblem(data as UserProblemRow)
  }

  async updateProblem(id: string, patch: ProblemPatch): Promise<Problem> {
    await this.requireUserId()
    const current = await this.getProblemOrThrow(id)
    const clean = validateNewProblem({ ...current, ...definedOnly(patch) })

    const { data, error } = await this.client
      .from('user_problems')
      .update({
        title: clean.title,
        url: clean.url ?? null,
        platform: clean.platform,
        topic: clean.topic ?? current.topic,
        difficulty: clean.difficulty,
        notes: clean.notes ?? null,
      })
      .eq('id', id)
      .select('*')
      .single()
    if (error) throw mapSupabaseError(error)
    return toProblem(data as UserProblemRow)
  }

  async deleteProblem(id: string): Promise<void> {
    await this.requireUserId()
    const { data, error } = await this.client
      .from('user_problems')
      .delete()
      .eq('id', id)
      .select('id')
    if (error) throw mapSupabaseError(error)
    if (!data || data.length === 0) {
      throw new RepositoryError('not-found', 'That problem no longer exists. Refresh the list.')
    }
  }

  async reviewProblem(id: string, rating: Rating): Promise<Problem> {
    const userId = await this.requireUserId()
    validateRating(rating)
    const current = await this.getProblemOrThrow(id)
    const next = applyReview(current, rating, this.today())

    const { data: updated, error: updateError } = await this.client
      .from('user_problems')
      .update({
        reps: next.reps,
        interval_days: next.intervalDays,
        ease: next.ease,
        due_on: next.dueOn,
        last_rating: rating,
      })
      .eq('id', id)
      .select('*')
      .single()
    if (updateError) throw mapSupabaseError(updateError)

    const { error: logError } = await this.client
      .from('review_logs')
      .insert({
        user_id: userId,
        user_problem_id: id,
        rating,
        interval_after: next.intervalDays,
        reviewed_at: this.now().toISOString(),
      })
    if (logError) throw mapSupabaseError(logError)

    return toProblem(updated as UserProblemRow)
  }

  async listReviews(sinceIso: string): Promise<ReviewLog[]> {
    await this.requireUserId()
    const sinceTimestamp = parseSinceTimestamp(sinceIso)
    const { data, error } = await this.client
      .from('review_logs')
      .select('*')
      .gte('reviewed_at', sinceTimestamp)
      .order('reviewed_at', { ascending: true })
    if (error) throw mapSupabaseError(error)
    return ((data ?? []) as ReviewLogRow[])
      .map(toReviewLog)
      .sort((a, b) => a.reviewedAt.localeCompare(b.reviewedAt))
  }

  async listProblemReviews(problemId: string): Promise<ReviewLog[]> {
    await this.requireUserId()
    await this.getProblemOrThrow(problemId)
    return this.getHistory(problemId)
  }

  async editReview(problemId: string, reviewId: string, rating: Rating, confidence?: Confidence): Promise<Problem> {
    validateRating(rating)
    return this.changeHistory(problemId, reviewId, rating, confidence)
  }

  async deleteReview(problemId: string, reviewId: string, confidence?: Confidence): Promise<Problem> {
    return this.changeHistory(problemId, reviewId, null, confidence)
  }

  /** The schedule is worked out here; the database function only saves it, all or nothing. */
  private async changeHistory(
    problemId: string,
    reviewId: string,
    rating: Rating | null,
    confidence?: Confidence,
  ): Promise<Problem> {
    await this.requireUserId()
    if (confidence !== undefined) validateConfidence(confidence)
    const current = await this.getProblemOrThrow(problemId)
    const plan = planHistoryChange(current, await this.getHistory(problemId), reviewId, rating, confidence)

    const { data, error } = await this.client.rpc('save_review_history', {
      p_problem_id: problemId,
      p_initial_confidence: plan.problem.initialConfidence,
      p_reps: plan.problem.reps,
      p_interval_days: plan.problem.intervalDays,
      p_ease: plan.problem.ease,
      p_due_on: plan.problem.dueOn,
      p_last_rating: plan.problem.lastRating ?? null,
      p_reviews: plan.reviews.map(({ id, rating, intervalAfter }) => ({ id, rating, interval_after: intervalAfter })),
      p_deleted_review_id: rating === null ? reviewId : null,
    })
    if (error) throw mapSupabaseError(error)
    return toProblem(data as UserProblemRow)
  }

  /** One problem's reviews, oldest first. */
  private async getHistory(problemId: string): Promise<ReviewLog[]> {
    const { data, error } = await this.client
      .from('review_logs')
      .select('*')
      .eq('user_problem_id', problemId)
      .order('reviewed_at', { ascending: true })
    if (error) throw mapSupabaseError(error)
    return ((data ?? []) as ReviewLogRow[]).map(toReviewLog)
  }

  private async requireUserId(): Promise<string> {
    const session = await this.getSession()
    if (!session) throw new RepositoryError('auth', 'Log in to see your problems.')
    return session.userId
  }

  private async getProblemOrThrow(id: string): Promise<Problem> {
    const { data, error } = await this.client
      .from('user_problems')
      .select('*')
      .eq('id', id)
      .maybeSingle()
    if (error) throw mapSupabaseError(error)
    if (!data) throw new RepositoryError('not-found', 'That problem no longer exists. Refresh the list.')
    return toProblem(data as UserProblemRow)
  }
}
