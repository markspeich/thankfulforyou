-- View-only Amazon Ads page (December 23, 2026). Additive: two new tables, no
-- changes to existing data.
-- 1. amazon_ads_connections keeps the workspace's encrypted Amazon Ads sign-in and
--    the advertiser account whose results are shown.
-- 2. amazon_ads_reports keeps the last results read from Amazon, plus the reports
--    Amazon is still preparing. A failed read only records its error.

create table public.amazon_ads_connections (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  status text not null default 'connected' check (status in ('connected', 'reconnect_required')),
  refresh_token_envelope jsonb not null,
  accounts jsonb not null default '[]'::jsonb check (jsonb_typeof(accounts) = 'array'),
  advertiser_account_id text,
  connected_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.amazon_ads_connections enable row level security;
revoke all on table public.amazon_ads_connections from public, anon, authenticated;
grant all on table public.amazon_ads_connections to service_role;

create table public.amazon_ads_reports (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  advertiser_account_id text,
  start_date date,
  end_date date,
  campaign_rows jsonb not null default '[]'::jsonb check (jsonb_typeof(campaign_rows) = 'array'),
  search_term_rows jsonb not null default '[]'::jsonb check (jsonb_typeof(search_term_rows) = 'array'),
  fetched_at timestamptz,
  pending jsonb,
  last_checked_at timestamptz,
  last_attempt_at timestamptz,
  last_error text
);

alter table public.amazon_ads_reports enable row level security;
revoke all on table public.amazon_ads_reports from public, anon, authenticated;
grant all on table public.amazon_ads_reports to service_role;
