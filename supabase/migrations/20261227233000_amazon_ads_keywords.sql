-- Pausing keywords and saved suggested bids on the Amazon Ads page (December 27, 2026).
-- Additive: one more kind of change and one new table. No existing row changes.
-- 1. 'target_state' pauses or restarts one keyword or other target. It keeps item_id and
--    item_name like a bid does.
-- 2. amazon_ads_suggested_bids keeps the suggested bids Amazon gave, described below.

alter table public.amazon_ads_changes drop constraint if exists amazon_ads_changes_field_check;
alter table public.amazon_ads_changes add constraint amazon_ads_changes_field_check
  check (field in ('state', 'budget', 'limit', 'bid', 'default_bid', 'target_state'));
alter table public.amazon_ads_changes drop constraint if exists amazon_ads_changes_item_check;
alter table public.amazon_ads_changes add constraint amazon_ads_changes_item_check
  check ((field in ('bid', 'default_bid', 'target_state')) = (item_id is not null));

-- Amazon refuses most requests for suggested bids, so the app keeps the ones it gets and
-- the hourly job asks for the rest. One row per keyword or other target, in whole cents.
create table if not exists public.amazon_ads_suggested_bids (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  advertiser_account_id text not null,
  target_id text not null,
  low_cents integer not null check (low_cents > 0),
  suggested_cents integer not null check (suggested_cents >= low_cents),
  high_cents integer not null check (high_cents >= suggested_cents),
  fetched_at timestamptz not null default now(),
  primary key (workspace_id, advertiser_account_id, target_id)
);

alter table public.amazon_ads_suggested_bids enable row level security;
revoke all on table public.amazon_ads_suggested_bids from public, anon, authenticated;
grant all on table public.amazon_ads_suggested_bids to service_role;
