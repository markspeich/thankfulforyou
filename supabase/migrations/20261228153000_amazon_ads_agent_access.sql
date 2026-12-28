-- Lets a Claude project read Amazon Ads and prepare changes with its own key (December 28, 2026).
-- Additive: two columns with defaults. No existing row changes meaning, and nobody gets access.
-- 1. can_prepare_ad_changes opens /api/amazon-ads to a Claude's existing key. It never allows
--    sending a change to Amazon: that still needs a person in amazon_ads_confirmers.
-- 2. reason is what the Claude says about a change, shown to the person who reviews it.
--    For a change a Claude prepared, created_by holds its todo_people id.

alter table public.todo_people
  add column if not exists can_prepare_ad_changes boolean not null default false;
alter table public.todo_people drop constraint if exists todo_people_ad_access_is_for_claude;
alter table public.todo_people add constraint todo_people_ad_access_is_for_claude
  check (kind = 'claude' or not can_prepare_ad_changes);

alter table public.amazon_ads_changes
  add column if not exists reason text not null default '' check (length(reason) <= 500);
