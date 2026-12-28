-- Weekly Amazon search positions (To-Do item 53, December 28, 2026). Additive: four new
-- tables, no change to existing data.
-- 1. amazon_search_settings has the weekly switch, the cap, and the last copy of the ad keywords.
-- 2. amazon_search_keywords has the keywords a person or a Claude added.
-- 3. amazon_search_runs has one row per check. Only one can be open at a time.
-- 4. amazon_search_checks has one row per keyword and check, with where our listings were.

create table if not exists public.amazon_search_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  keyword_cap integer not null default 800 check (keyword_cap between 1 and 5000),
  -- Off until a confirmer turns it on. Until then only the first small check runs.
  weekly_on boolean not null default false,
  -- The keywords of running campaigns, most views first.
  ad_keywords jsonb not null default '[]'::jsonb check (jsonb_typeof(ad_keywords) = 'array'),
  ad_keywords_at timestamptz,
  problem text,
  updated_at timestamptz not null default now()
);

create table if not exists public.amazon_search_keywords (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  keyword text not null check (keyword <> '' and char_length(keyword) <= 80),
  -- A sign-in or a Claude in todo_people.
  added_by uuid,
  added_at timestamptz not null default now(),
  primary key (workspace_id, keyword)
);

create table if not exists public.amazon_search_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  is_first boolean not null default false,
  keyword_count integer not null check (keyword_count > 0),
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index if not exists amazon_search_runs_one_open_idx on public.amazon_search_runs (workspace_id) where finished_at is null;
create index if not exists amazon_search_runs_started_idx on public.amazon_search_runs (workspace_id, started_at desc);

create table if not exists public.amazon_search_checks (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.amazon_search_runs(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  keyword text not null,
  -- queued, then sending (saved before the paid request), waiting for the answer, and checked or failed.
  status text not null default 'queued' check (status in ('queued', 'sending', 'waiting', 'checked', 'failed')),
  task_id text,
  sent_at timestamptz,
  checked_at timestamptz,
  -- Millionths of a dollar, because one search costs a fraction of a cent.
  cost_micros integer,
  normal_count integer,
  ad_count integer,
  -- Only our own listings: asin, title, normal, normalOverall, ad, adOverall.
  positions jsonb not null default '[]'::jsonb check (jsonb_typeof(positions) = 'array'),
  message text,
  unique (run_id, keyword)
);
create index if not exists amazon_search_checks_open_idx on public.amazon_search_checks (run_id, status) where status in ('queued', 'sending', 'waiting');
create index if not exists amazon_search_checks_keyword_idx on public.amazon_search_checks (workspace_id, keyword);

alter table public.amazon_search_settings enable row level security;
alter table public.amazon_search_keywords enable row level security;
alter table public.amazon_search_runs enable row level security;
alter table public.amazon_search_checks enable row level security;
revoke all on table public.amazon_search_settings, public.amazon_search_keywords, public.amazon_search_runs, public.amazon_search_checks from public, anon, authenticated;
grant all on table public.amazon_search_settings, public.amazon_search_keywords, public.amazon_search_runs, public.amazon_search_checks to service_role;
