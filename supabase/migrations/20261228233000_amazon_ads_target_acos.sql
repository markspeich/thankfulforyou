-- The ACOS target on the Amazon Ads dashboard (To-Do item 55). Additive: one empty column.
-- It only draws a line on a chart. Null means no target has been set.
alter table public.amazon_ads_connections
  add column if not exists target_acos_percent integer check (target_acos_percent between 1 and 100);
