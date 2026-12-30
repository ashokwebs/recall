-- Lets users edit and delete past reviews.
-- For projects created before this file existed: run it once in the Supabase SQL
-- editor, before updating the app. Running it again is safe.
-- New projects only need schema.sql, which already includes it.

-- How the first solve felt. Empty on problems logged before this column existed.
alter table public.user_problems
  add column if not exists initial_confidence text
  check (initial_confidence in ('struggled','okay','smooth'));

-- Saves a problem's schedule and review history together after a review is
-- edited or deleted, so a dropped connection can't leave half the changes.
-- The app works out the values (app/src/lib/scheduler.ts); this only stores them.
-- p_reviews is every review that is left: [{ "id", "rating", "interval_after" }].
create or replace function public.save_review_history(
  p_problem_id         uuid,
  p_initial_confidence text,
  p_reps               integer,
  p_interval_days      integer,
  p_ease               numeric,
  p_due_on             date,
  p_last_rating        smallint,
  p_reviews            jsonb,
  p_deleted_review_id  uuid default null
)
returns public.user_problems
language plpgsql
security invoker  -- row-level security still applies to every statement below
set search_path = ''
as $$
declare
  saved   public.user_problems;
  updated integer;
begin
  -- The problem must belong to the signed-in user. This also locks it.
  perform 1 from public.user_problems p
    where p.id = p_problem_id and p.user_id = auth.uid()
    for update;
  if not found then
    raise exception 'Problem not found' using errcode = 'P0002';
  end if;

  if p_deleted_review_id is not null then
    delete from public.review_logs r
      where r.id = p_deleted_review_id
        and r.user_problem_id = p_problem_id
        and r.user_id = auth.uid();
    if not found then
      raise exception 'Review history changed' using errcode = '55000';
    end if;
  end if;

  update public.review_logs r
    set rating = n.rating, interval_after = n.interval_after
    from jsonb_to_recordset(p_reviews) as n(id uuid, rating smallint, interval_after integer)
    where r.id = n.id
      and r.user_problem_id = p_problem_id
      and r.user_id = auth.uid();
  get diagnostics updated = row_count;

  -- Every review sent must exist, and none may be missing from the list.
  if updated <> jsonb_array_length(p_reviews)
    or updated <> (select count(*) from public.review_logs r where r.user_problem_id = p_problem_id)
  then
    raise exception 'Review history changed' using errcode = '55000';
  end if;

  update public.user_problems p
    set initial_confidence = p_initial_confidence,
        reps = p_reps,
        interval_days = p_interval_days,
        ease = p_ease,
        due_on = p_due_on,
        last_rating = p_last_rating
    where p.id = p_problem_id and p.user_id = auth.uid()
    returning p.* into saved;
  return saved;
end;
$$;

revoke execute on function public.save_review_history(uuid, text, integer, integer, numeric, date, smallint, jsonb, uuid) from public, anon;
grant execute on function public.save_review_history(uuid, text, integer, integer, numeric, date, smallint, jsonb, uuid) to authenticated;
