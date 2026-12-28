-- Limits that only a confirmer sets, a stop switch for sending, changes confirmed together, and more kinds of ad changes.
alter table public.amazon_ads_connections
  add column if not exists max_bid_cents integer check (max_bid_cents > 0),
  add column if not exists max_campaign_budget_cents integer check (max_campaign_budget_cents > 0),
  add column if not exists max_increase_percent integer check (max_increase_percent > 0),
  add column if not exists sending_stopped boolean not null default false;

alter table public.amazon_ads_changes add column if not exists batch_id uuid;
create index if not exists amazon_ads_changes_batch_idx on public.amazon_ads_changes (workspace_id, batch_id) where batch_id is not null;

alter table public.amazon_ads_changes drop constraint if exists amazon_ads_changes_field_check;
alter table public.amazon_ads_changes add constraint amazon_ads_changes_field_check
  check (field in ('state', 'budget', 'limit', 'bid', 'default_bid', 'target_state', 'negative', 'new_campaign', 'new_target', 'group_state', 'product_state', 'placement', 'bid_strategy'));
alter table public.amazon_ads_changes drop constraint if exists amazon_ads_changes_item_check;
alter table public.amazon_ads_changes add constraint amazon_ads_changes_item_check
  check ((field in ('bid', 'default_bid', 'target_state', 'negative', 'new_target', 'group_state', 'product_state', 'placement', 'bid_strategy')) = (item_id is not null));
