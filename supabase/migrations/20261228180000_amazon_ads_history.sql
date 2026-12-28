-- Permanent daily history of Amazon Ads results (December 28, 2026). Additive: two new
-- tables and two new functions. No existing data changes.
-- 1. amazon_ads_daily has one row per day and campaign, keyword, search term, placement,
--    or advertised product. Money is in whole cents. Nothing deletes old days.
-- 2. amazon_ads_history_jobs keeps, per kind, the report Amazon is preparing and how far
--    back the history goes.
-- 3. save_amazon_ads_days replaces the days of one finished report in one step, because
--    Amazon corrects recent days. It refuses an empty report, so it can't clear history.
-- 4. read_amazon_ads_days gives saved days, one row per day or added up.

create table if not exists public.amazon_ads_daily (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  advertiser_account_id text not null,
  kind text not null check (kind in ('campaigns', 'targets', 'searchTerms', 'placements', 'products')),
  day date not null,
  -- The keyword, search term, placement, or product within its campaign and ad group.
  item_id text not null default '',
  item_name text not null default '',
  campaign_id text not null,
  campaign_name text not null default '',
  ad_group_id text not null default '',
  ad_group_name text not null default '',
  impressions integer not null check (impressions >= 0),
  clicks integer not null check (clicks >= 0),
  spend_cents integer not null,
  sales_cents integer not null,
  orders integer not null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, advertiser_account_id, kind, day, campaign_id, ad_group_id, item_id)
);

alter table public.amazon_ads_daily enable row level security;
revoke all on table public.amazon_ads_daily from public, anon, authenticated;
grant all on table public.amazon_ads_daily to service_role;

create table if not exists public.amazon_ads_history_jobs (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  advertiser_account_id text not null,
  kind text not null check (kind in ('campaigns', 'targets', 'searchTerms', 'placements', 'products')),
  report_id text,
  start_date date,
  end_date date,
  requested_at timestamptz,
  -- When the last 30 days were last saved, and the first day Amazon was asked for so far.
  recent_at timestamptz,
  reaches_back_to date,
  -- True once Amazon has no older days to give.
  is_complete boolean not null default false,
  -- After a refusal, no new request before this time.
  not_before timestamptz,
  misses integer not null default 0,
  field_choice integer not null default 0,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, advertiser_account_id, kind),
  check ((report_id is null) = (requested_at is null)),
  check (report_id is null or (start_date is not null and end_date >= start_date))
);

alter table public.amazon_ads_history_jobs enable row level security;
revoke all on table public.amazon_ads_history_jobs from public, anon, authenticated;
grant all on table public.amazon_ads_history_jobs to service_role;

create or replace function public.save_amazon_ads_days(
  p_workspace_id uuid, p_account_id text, p_kind text, p_start date, p_end date, p_rows jsonb
) returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved integer;
  known_names jsonb := '{}'::jsonb;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'An empty report cannot replace saved days.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) as entry where (entry ->> 'day')::date not between p_start and p_end) then
    raise exception 'A row is outside the days of its report.' using errcode = '22023';
  end if;
  -- Amazon stops listing a deleted keyword, so keep the name saved before.
  if p_kind = 'targets' then
    select coalesce(jsonb_object_agg(known.item_id, known.item_name), '{}'::jsonb) into known_names from (
      select distinct on (item_id) item_id, item_name from public.amazon_ads_daily
      where workspace_id = p_workspace_id and advertiser_account_id = p_account_id and kind = p_kind and item_name <> ''
      order by item_id, day desc
    ) as known;
  end if;
  delete from public.amazon_ads_daily
    where workspace_id = p_workspace_id and advertiser_account_id = p_account_id and kind = p_kind and day between p_start and p_end;
  insert into public.amazon_ads_daily (workspace_id, advertiser_account_id, kind, day, item_id, item_name, campaign_id, campaign_name, ad_group_id, ad_group_name, impressions, clicks, spend_cents, sales_cents, orders)
    select p_workspace_id, p_account_id, p_kind, entry.day, entry.item_id, coalesce(nullif(entry.item_name, ''), known_names ->> entry.item_id, ''), entry.campaign_id, entry.campaign_name, entry.ad_group_id, entry.ad_group_name, entry.impressions, entry.clicks, entry.spend_cents, entry.sales_cents, entry.orders
    from jsonb_to_recordset(p_rows) as entry(day date, item_id text, item_name text, campaign_id text, campaign_name text, ad_group_id text, ad_group_name text, impressions integer, clicks integer, spend_cents integer, sales_cents integer, orders integer);
  get diagnostics saved = row_count;
  return saved;
end;
$$;

revoke all on function public.save_amazon_ads_days(uuid, text, text, date, date, jsonb) from public, anon, authenticated;
grant execute on function public.save_amazon_ads_days(uuid, text, text, date, date, jsonb) to service_role;

create or replace function public.read_amazon_ads_days(
  p_workspace_id uuid, p_account_id text, p_kind text, p_start date, p_end date,
  p_campaign_id text, p_ad_group_id text, p_totals boolean, p_offset integer, p_limit integer
) returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with shaped as (
    select case when p_totals then null else day end as day, campaign_id, ad_group_id, item_id,
      coalesce((array_agg(campaign_name order by amazon_ads_daily.day desc) filter (where campaign_name <> ''))[1], '') as campaign_name,
      coalesce((array_agg(ad_group_name order by amazon_ads_daily.day desc) filter (where ad_group_name <> ''))[1], '') as ad_group_name,
      coalesce((array_agg(item_name order by amazon_ads_daily.day desc) filter (where item_name <> ''))[1], '') as item_name,
      sum(impressions) as impressions, sum(clicks) as clicks, sum(spend_cents) as spend_cents, sum(sales_cents) as sales_cents, sum(orders) as orders
    from public.amazon_ads_daily
    where workspace_id = p_workspace_id and advertiser_account_id = p_account_id and kind = p_kind and day between p_start and p_end
      and (p_campaign_id is null or campaign_id = p_campaign_id) and (p_ad_group_id is null or ad_group_id = p_ad_group_id)
    group by 1, 2, 3, 4
  ), page as (
    select row_number() over (order by day desc nulls last, spend_cents desc, clicks desc, impressions desc, campaign_id, ad_group_id, item_id) as position, shaped.* from shaped
    order by position offset p_offset limit p_limit
  )
  select jsonb_build_object(
    'count', (select count(*) from shaped),
    'rows', coalesce((select jsonb_agg(to_jsonb(page) - 'position' order by position) from page), '[]'::jsonb),
    'first_day', (select min(day) from public.amazon_ads_daily where workspace_id = p_workspace_id and advertiser_account_id = p_account_id and kind = p_kind),
    'last_day', (select max(day) from public.amazon_ads_daily where workspace_id = p_workspace_id and advertiser_account_id = p_account_id and kind = p_kind)
  );
$$;

revoke all on function public.read_amazon_ads_days(uuid, text, text, date, date, text, text, boolean, integer, integer) from public, anon, authenticated;
grant execute on function public.read_amazon_ads_days(uuid, text, text, date, date, text, text, boolean, integer, integer) to service_role;
