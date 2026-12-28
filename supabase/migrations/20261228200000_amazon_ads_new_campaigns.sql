-- New Amazon Ads campaigns (December 28, 2026). Additive: one empty column and one more kind of
-- change. No existing row changes.
-- 'new_campaign' creates a paused campaign. plan holds what it will have: its budget, bidding, ad
-- groups, products, keywords, and negative keywords. Until Amazon has given the campaign an id,
-- campaign_id is 'new:' and its name, so a new version replaces the one that is waiting.

alter table public.amazon_ads_changes add column if not exists plan jsonb;
alter table public.amazon_ads_changes drop constraint if exists amazon_ads_changes_field_check;
alter table public.amazon_ads_changes add constraint amazon_ads_changes_field_check
  check (field in ('state', 'budget', 'limit', 'bid', 'default_bid', 'target_state', 'negative', 'new_campaign'));
alter table public.amazon_ads_changes drop constraint if exists amazon_ads_changes_plan_check;
alter table public.amazon_ads_changes add constraint amazon_ads_changes_plan_check
  check ((field = 'new_campaign') = (plan is not null));
