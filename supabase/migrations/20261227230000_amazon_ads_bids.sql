-- Bid changes on the Amazon Ads page (December 27, 2026). Additive: new columns and two
-- more kinds of change. No existing row changes.
-- 1. A bid change belongs to one keyword or other target ('bid'), or to an ad group whose
--    keywords use its bid when they have none of their own ('default_bid'). item_id and
--    item_name say which. Campaign changes leave them empty.
-- 2. target_rows keeps the results per keyword. It stays empty when Amazon could not
--    prepare them, and target_error says why.

alter table public.amazon_ads_changes
  add column if not exists item_id text,
  add column if not exists item_name text not null default '';
alter table public.amazon_ads_changes drop constraint if exists amazon_ads_changes_field_check;
alter table public.amazon_ads_changes add constraint amazon_ads_changes_field_check
  check (field in ('state', 'budget', 'limit', 'bid', 'default_bid'));
alter table public.amazon_ads_changes drop constraint if exists amazon_ads_changes_item_check;
alter table public.amazon_ads_changes add constraint amazon_ads_changes_item_check
  check ((field in ('bid', 'default_bid')) = (item_id is not null));

alter table public.amazon_ads_reports
  add column if not exists target_rows jsonb check (target_rows is null or jsonb_typeof(target_rows) = 'array'),
  add column if not exists target_error text;
