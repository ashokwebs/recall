-- Recall database schema. Run once in the Supabase SQL editor.
-- Every table is protected by row-level security: users only see their own rows.

create table if not exists public.user_problems (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  title         text not null,
  url           text,
  platform      text not null default 'other'
                check (platform in ('leetcode','codeforces','codechef','geeksforgeeks','hackerrank','other')),
  topic         text not null default 'general',
  difficulty    text not null default 'medium'
                check (difficulty in ('easy','medium','hard')),
  notes         text,
  sheet_slug    text,            -- e.g. 'blind75' when the problem comes from a sheet
  sheet_item_key text,           -- stable key of the item inside that sheet
  solved_on     date not null default current_date,
  reps          integer not null default 0,
  interval_days integer not null default 1,
  ease          numeric(5,2) not null default 2.50,
  due_on        date not null default (current_date + 1),
  last_rating   smallint check (last_rating between 1 and 4),
  initial_confidence text        -- how the first solve felt; empty on older problems
                check (initial_confidence in ('struggled','okay','smooth')),
  created_at    timestamptz not null default now()
);

create index if not exists user_problems_due_idx on public.user_problems (user_id, due_on);
create unique index if not exists user_problems_url_uniq
  on public.user_problems (user_id, url) where url is not null;

create table if not exists public.review_logs (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users(id) on delete cascade,
  user_problem_id  uuid not null references public.user_problems(id) on delete cascade,
  rating           smallint not null check (rating between 1 and 4),
  interval_after   integer not null,
  reviewed_at      timestamptz not null default now()
);

create index if not exists review_logs_user_idx on public.review_logs (user_id, reviewed_at);

alter table public.user_problems enable row level security;
alter table public.review_logs  enable row level security;

create policy "own problems: select" on public.user_problems for select using (auth.uid() = user_id);
create policy "own problems: insert" on public.user_problems for insert with check (auth.uid() = user_id);
create policy "own problems: update" on public.user_problems for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own problems: delete" on public.user_problems for delete using (auth.uid() = user_id);

create policy "own reviews: select" on public.review_logs for select using (auth.uid() = user_id);
create policy "own reviews: insert" on public.review_logs for insert with check (
  auth.uid() = user_id
  and exists (
    select 1 from public.user_problems p
    where p.id = user_problem_id and p.user_id = auth.uid()
  )
);
create policy "own reviews: update" on public.review_logs for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.user_problems p
      where p.id = user_problem_id and p.user_id = auth.uid()
    )
  );
create policy "own reviews: delete" on public.review_logs for delete using (auth.uid() = user_id);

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
