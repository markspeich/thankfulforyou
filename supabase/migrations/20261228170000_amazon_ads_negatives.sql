-- Negative keywords on Amazon Ads (December 28, 2026). Additive: one more kind of change.
-- No existing row changes.
-- 'negative' adds or removes one negative keyword of a campaign or an ad group. item_id says
-- where it is, its match type, and its words; the values are 'ADDED' and 'REMOVED'.

alter table public.amazon_ads_changes drop constraint if exists amazon_ads_changes_field_check;
alter table public.amazon_ads_changes add constraint amazon_ads_changes_field_check
  check (field in ('state', 'budget', 'limit', 'bid', 'default_bid', 'target_state', 'negative'));
alter table public.amazon_ads_changes drop constraint if exists amazon_ads_changes_item_check;
alter table public.amazon_ads_changes add constraint amazon_ads_changes_item_check
  check ((field in ('bid', 'default_bid', 'target_state', 'negative')) = (item_id is not null));
