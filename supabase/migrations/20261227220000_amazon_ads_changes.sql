-- Pausing, restarting, and budget changes for Amazon Ads (December 27, 2026). Additive:
-- two new tables and one empty column, no changes to existing data.
-- 1. amazon_ads_changes is both the queue of prepared changes and the permanent change
--    log. A change is prepared ("ready") by any member, and sent only after someone listed
--    in amazon_ads_confirmers confirms it. Budgets and limits are whole cents.
-- 2. amazon_ads_confirmers lists the members who may send ad changes and set the limit.
--    It starts empty, and permission to confirm listing changes does not count here.
-- 3. daily_budget_limit_cents is the most the daily budgets of all running campaigns may
--    add up to. The app fills it with the current total the first time it reads them.

create table if not exists public.amazon_ads_changes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  advertiser_account_id text not null,
  campaign_id text,
  campaign_name text not null default '',
  field text not null check (field in ('state', 'budget', 'limit')),
  before_value text not null,
  after_value text not null,
  status text not null default 'ready' check (status in ('ready', 'discarded', 'sending', 'accepted', 'applied', 'failed', 'unknown')),
  message text,
  created_by uuid,
  created_at timestamptz not null default now(),
  confirmed_by uuid,
  confirmed_at timestamptz,
  finished_at timestamptz,
  check ((field = 'limit') = (campaign_id is null)),
  check (before_value <> after_value)
);

create index if not exists amazon_ads_changes_recent_idx
  on public.amazon_ads_changes (workspace_id, advertiser_account_id, created_at desc);
-- One change is sent at a time, so two together can't pass the daily limit.
create unique index if not exists amazon_ads_changes_one_sending_idx
  on public.amazon_ads_changes (workspace_id) where status = 'sending';

alter table public.amazon_ads_changes enable row level security;
revoke all on table public.amazon_ads_changes from public, anon, authenticated;
grant all on table public.amazon_ads_changes to service_role;

create table if not exists public.amazon_ads_confirmers (
  workspace_id uuid not null,
  user_id uuid not null,
  granted_by uuid,
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id),
  foreign key (workspace_id, user_id) references public.workspace_memberships(workspace_id, user_id) on delete cascade
);

alter table public.amazon_ads_confirmers enable row level security;
revoke all on table public.amazon_ads_confirmers from public, anon, authenticated;
grant all on table public.amazon_ads_confirmers to service_role;

alter table public.amazon_ads_connections
  add column if not exists daily_budget_limit_cents integer check (daily_budget_limit_cents > 0);
