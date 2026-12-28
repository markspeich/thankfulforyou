-- Two more kinds of ad changes: a campaign's name, and its start and end dates.
alter table public.amazon_ads_changes drop constraint if exists amazon_ads_changes_field_check;
alter table public.amazon_ads_changes add constraint amazon_ads_changes_field_check
  check (field in ('state', 'budget', 'limit', 'bid', 'default_bid', 'target_state', 'negative', 'new_campaign', 'new_target', 'group_state', 'product_state', 'placement', 'bid_strategy', 'name', 'dates'));
alter table public.amazon_ads_changes drop constraint if exists amazon_ads_changes_item_check;
alter table public.amazon_ads_changes add constraint amazon_ads_changes_item_check
  check ((field in ('bid', 'default_bid', 'target_state', 'negative', 'new_target', 'group_state', 'product_state', 'placement', 'bid_strategy', 'name', 'dates')) = (item_id is not null));
