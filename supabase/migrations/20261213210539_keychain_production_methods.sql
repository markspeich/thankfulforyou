-- 3D printed production (see docs/requirements.md, "3D printed production").
-- Additive only.

-- Each production batch is either the laser-cut acrylic batch or the 3D printed
-- batch. Existing batches are acrylic.
alter table public.production_batches
  add column if not exists kind text not null default 'acrylic';
alter table public.production_batches
  drop constraint if exists production_batches_kind_check;
alter table public.production_batches
  add constraint production_batches_kind_check check (kind in ('acrylic', 'printed'));
create index if not exists production_batches_workspace_kind_updated_idx
  on public.production_batches (workspace_id, kind, updated_at desc);
-- One 3D printed batch per workspace; the app creates it on first use.
create unique index if not exists production_batches_one_printed_per_workspace_idx
  on public.production_batches (workspace_id) where kind = 'printed';

-- Production-method tags read from the order's ShipStation shipment
-- ("Laser Cut Acrylic", "3d Printed"). Null: never checked or no shipment found.
-- Empty array: checked and the shipment has neither tag.
alter table public.order_items add column if not exists production_tags text[];
alter table public.order_items add column if not exists production_tags_checked_at timestamptz;
-- Name the operator corrected for a 3D printed keychain; null uses the
-- personalization name.
alter table public.order_items add column if not exists keychain_name text;

-- Listing key used for production-method mapping: the Amazon SKU when present,
-- otherwise the marketplace listing id.
create or replace function public.order_item_listing_key(p_source_json jsonb, p_listing_id text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when nullif(btrim(p_source_json ->> 'sku'), '') is not null then 'sku:' || btrim(p_source_json ->> 'sku')
    when nullif(btrim(p_listing_id), '') is not null then 'listing:' || btrim(p_listing_id)
  end
$$;

-- How each listing or SKU is produced, and for 3D printed listings which
-- keychain design to build.
create table if not exists public.listing_production_methods (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  listing_key text not null,
  production_method text not null check (production_method in ('acrylic', 'printed')),
  keychain_design text,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (workspace_id, listing_key)
);

alter table public.listing_production_methods enable row level security;
grant select, insert, update, delete on public.listing_production_methods to authenticated;
grant all on public.listing_production_methods to service_role;

drop policy if exists listing_production_methods_member_all on public.listing_production_methods;
create policy listing_production_methods_member_all
on public.listing_production_methods
for all
to authenticated
using (
  exists (
    select 1 from public.workspace_memberships memberships
    where memberships.workspace_id = listing_production_methods.workspace_id
      and memberships.user_id = (select auth.uid())
  )
)
with check (
  exists (
    select 1 from public.workspace_memberships memberships
    where memberships.workspace_id = listing_production_methods.workspace_id
      and memberships.user_id = (select auth.uid())
  )
);

-- Order summaries also report production tags, the listing key and whether
-- each item is in the 3D printed batch. Otherwise unchanged from
-- 20261009205010_orders_search_current_paging_contract.sql.
create or replace function public.list_workspace_order_summaries(
  p_workspace_id uuid,
  p_active_batch_id uuid default null,
  p_status_filter text default 'open',
  p_batch_filter text default 'all',
  p_search_term text default '',
  p_requested_limit integer default 50,
  p_cursor_sort_key text default null,
  p_cursor_group_id text default null,
  p_sort_by text default 'shipByDate',
  p_sort_direction text default 'asc',
  p_ship_by_from date default null,
  p_ship_by_to date default null
)
returns table (
  group_id text, sort_key text, order_number text, buyer_name text, group_status text,
  is_in_active_batch boolean, ship_by_date date, order_date timestamptz, item_count bigint, items jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  with search_params as (
    select replace(replace(replace(lower(coalesce(p_search_term, '')), E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') as term
  ), grouped_candidates as materialized (
    select case when nullif(btrim(orders.order_number), '') is not null then 'order:' || orders.order_number else 'item:' || orders.id end as group_id,
      (array_agg(orders.order_number order by orders.created_at, orders.id))[1] as order_number,
      (array_agg(orders.buyer_name order by orders.created_at, orders.id))[1] as buyer_name,
      case when bool_and(orders.status = 'complete') then 'complete' when bool_and(orders.status = 'skipped') then 'skipped' when not bool_or(orders.status = 'open') then 'archived' else 'open' end as group_status,
      bool_or(exists (select 1 from public.batch_items memberships where p_active_batch_id is not null and memberships.workspace_id = p_workspace_id and memberships.batch_id = p_active_batch_id and memberships.order_item_id = orders.id and memberships.status = 'active')) as is_in_active_batch,
      min(orders.ship_by_date) as ship_by_date, min(orders.order_date) as order_date, count(*) as item_count
    from public.order_items orders
    left join public.designs designs on designs.workspace_id = p_workspace_id and designs.order_item_id = orders.id
    cross join search_params search
    where orders.workspace_id = p_workspace_id and not (coalesce(p_search_term, '') = '' and coalesce(p_sort_by, '') = 'shipByDate' and coalesce(p_sort_direction, '') = 'asc')
    group by case when nullif(btrim(orders.order_number), '') is not null then 'order:' || orders.order_number else 'item:' || orders.id end
    having (p_status_filter = 'all' or (p_status_filter = 'complete' and bool_and(orders.status = 'complete')) or (p_status_filter = 'skipped' and bool_and(orders.status = 'skipped')) or (p_status_filter = 'open' and bool_or(orders.status = 'open')))
      and (p_batch_filter = 'all' or (p_batch_filter = 'inBatch' and bool_or(exists (select 1 from public.batch_items memberships where p_active_batch_id is not null and memberships.workspace_id = p_workspace_id and memberships.batch_id = p_active_batch_id and memberships.order_item_id = orders.id and memberships.status = 'active'))) or (p_batch_filter = 'notInBatch' and not bool_or(exists (select 1 from public.batch_items memberships where p_active_batch_id is not null and memberships.workspace_id = p_workspace_id and memberships.batch_id = p_active_batch_id and memberships.order_item_id = orders.id and memberships.status = 'active'))))
      and (p_ship_by_from is null or min(orders.ship_by_date) >= p_ship_by_from)
      and (p_ship_by_to is null or min(orders.ship_by_date) <= p_ship_by_to)
      and (coalesce(p_search_term, '') = '' or bool_or(lower(coalesce(orders.order_number, '')) like '%' || search.term || '%' escape E'\\' or lower(coalesce(orders.buyer_name, '')) like '%' || search.term || '%' escape E'\\' or lower(coalesce(orders.listing_id, '')) like '%' || search.term || '%' escape E'\\' or lower(coalesce(orders.transaction_id, '')) like '%' || search.term || '%' escape E'\\' or lower(coalesce(orders.imported_color, '')) like '%' || search.term || '%' escape E'\\' or lower(coalesce(orders.source_json ->> 'listingTitle', '')) like '%' || search.term || '%' escape E'\\' or lower(coalesce(orders.source_json ->> 'title', '')) like '%' || search.term || '%' escape E'\\' or lower(coalesce(designs.design_text, '')) like '%' || search.term || '%' escape E'\\' or exists (select 1 from public.design_lines lines where lines.design_id = designs.id and lower(coalesce(lines.text, '')) like '%' || search.term || '%' escape E'\\')))
  ), sortable as (
    select candidate.*, case p_sort_by when 'orderNumber' then case when nullif(btrim(candidate.order_number), '') ~ '^[0-9]+$' then '3:' || lpad(btrim(candidate.order_number), 64, '0') when nullif(btrim(candidate.order_number), '') is not null then '2:' || lower(btrim(candidate.order_number)) end when 'orderDate' then to_char(candidate.order_date at time zone 'UTC', 'YYYYMMDDHH24MISSUS') when 'buyerName' then nullif(lower(btrim(candidate.buyer_name)), '') when 'itemCount' then lpad(candidate.item_count::text, 20, '0') when 'inBatch' then case when candidate.is_in_active_batch then '1' else '0' end else to_char(candidate.ship_by_date, 'YYYYMMDD') end as sort_value
    from grouped_candidates candidate
  ), keyed as (
    select sortable.*, (case when sortable.sort_value is null then '1:' else '0:' end) || coalesce(sortable.sort_value, '') as sort_key from sortable
  ), searched_page_keys as materialized (
    select keyed.group_id, keyed.sort_key, keyed.sort_value from keyed
    where p_cursor_sort_key is null or p_cursor_group_id is null or left(keyed.sort_key, 2) > left(p_cursor_sort_key, 2) or (left(keyed.sort_key, 2) = left(p_cursor_sort_key, 2) and ((p_sort_direction = 'asc' and (substr(keyed.sort_key, 3), keyed.group_id) > (substr(p_cursor_sort_key, 3), p_cursor_group_id)) or (p_sort_direction = 'desc' and (substr(keyed.sort_key, 3), keyed.group_id) < (substr(p_cursor_sort_key, 3), p_cursor_group_id))))
    order by (keyed.sort_value is null) asc, case when p_sort_direction = 'asc' then keyed.sort_value end asc, case when p_sort_direction = 'desc' then keyed.sort_value end desc, case when p_sort_direction = 'asc' then keyed.group_id end asc, case when p_sort_direction = 'desc' then keyed.group_id end desc
    limit least(greatest(coalesce(p_requested_limit, 50), 1), 50) + 1
  ), summary_all as materialized (
    select summaries.group_id, summaries.ship_by_sort_key as sort_key, nullif(substr(summaries.ship_by_sort_key, 3), '') as sort_value
    from public.order_group_summaries summaries
    where coalesce(p_search_term, '') = '' and coalesce(p_sort_by, '') = 'shipByDate' and coalesce(p_sort_direction, '') = 'asc'
      and summaries.workspace_id = p_workspace_id
      and p_status_filter = 'all'
      and (p_batch_filter = 'all' or (p_batch_filter = 'notInBatch' and not exists (select 1 from public.production_batches batches where batches.workspace_id = p_workspace_id and batches.id = p_active_batch_id)))
      and (summaries.ship_by_sort_key, summaries.group_id) > (case when p_cursor_sort_key is null or p_cursor_group_id is null then '' else p_cursor_sort_key end, case when p_cursor_sort_key is null or p_cursor_group_id is null then '' else p_cursor_group_id end)
      and (p_ship_by_from is null or summaries.ship_by_sort_key >= '0:' || to_char(p_ship_by_from, 'YYYYMMDD'))
      and (p_ship_by_to is null or summaries.ship_by_sort_key <= '0:' || to_char(p_ship_by_to, 'YYYYMMDD'))
      and (p_ship_by_from is null or summaries.ship_by_sort_key <> '1:')
    order by summaries.ship_by_sort_key asc, summaries.group_id asc
    limit least(greatest(coalesce(p_requested_limit, 50), 1), 50) + 1
  ), summary_status as materialized (
    select summaries.group_id, summaries.ship_by_sort_key as sort_key, nullif(substr(summaries.ship_by_sort_key, 3), '') as sort_value
    from public.order_group_summaries summaries
    where coalesce(p_search_term, '') = '' and coalesce(p_sort_by, '') = 'shipByDate' and coalesce(p_sort_direction, '') = 'asc'
      and summaries.workspace_id = p_workspace_id
      and p_status_filter in ('open','skipped','complete') and summaries.group_status = p_status_filter
      and (p_batch_filter = 'all' or (p_batch_filter = 'notInBatch' and not exists (select 1 from public.production_batches batches where batches.workspace_id = p_workspace_id and batches.id = p_active_batch_id)))
      and (summaries.ship_by_sort_key, summaries.group_id) > (case when p_cursor_sort_key is null or p_cursor_group_id is null then '' else p_cursor_sort_key end, case when p_cursor_sort_key is null or p_cursor_group_id is null then '' else p_cursor_group_id end)
      and (p_ship_by_from is null or summaries.ship_by_sort_key >= '0:' || to_char(p_ship_by_from, 'YYYYMMDD'))
      and (p_ship_by_to is null or summaries.ship_by_sort_key <= '0:' || to_char(p_ship_by_to, 'YYYYMMDD'))
      and (p_ship_by_from is null or summaries.ship_by_sort_key <> '1:')
    order by summaries.ship_by_sort_key asc, summaries.group_id asc
    limit least(greatest(coalesce(p_requested_limit, 50), 1), 50) + 1
  ), batch_all as materialized (
    select visibility.group_id, visibility.ship_by_sort_key as sort_key, nullif(substr(visibility.ship_by_sort_key, 3), '') as sort_value
    from public.order_group_batch_visibility visibility
    where coalesce(p_search_term, '') = '' and coalesce(p_sort_by, '') = 'shipByDate' and coalesce(p_sort_direction, '') = 'asc'
      and visibility.workspace_id = p_workspace_id
      and p_status_filter = 'all'
      and p_batch_filter in ('inBatch','notInBatch')
      and visibility.batch_id = p_active_batch_id
      and visibility.is_in_batch = (p_batch_filter = 'inBatch')
      and (visibility.ship_by_sort_key, visibility.group_id) > (case when p_cursor_sort_key is null or p_cursor_group_id is null then '' else p_cursor_sort_key end, case when p_cursor_sort_key is null or p_cursor_group_id is null then '' else p_cursor_group_id end)
      and (p_ship_by_from is null or visibility.ship_by_sort_key >= '0:' || to_char(p_ship_by_from, 'YYYYMMDD'))
      and (p_ship_by_to is null or visibility.ship_by_sort_key <= '0:' || to_char(p_ship_by_to, 'YYYYMMDD'))
      and (p_ship_by_from is null or visibility.ship_by_sort_key <> '1:')
    order by visibility.ship_by_sort_key asc, visibility.group_id asc
    limit least(greatest(coalesce(p_requested_limit, 50), 1), 50) + 1
  ), batch_status as materialized (
    select visibility.group_id, visibility.ship_by_sort_key as sort_key, nullif(substr(visibility.ship_by_sort_key, 3), '') as sort_value
    from public.order_group_batch_visibility visibility
    where coalesce(p_search_term, '') = '' and coalesce(p_sort_by, '') = 'shipByDate' and coalesce(p_sort_direction, '') = 'asc'
      and visibility.workspace_id = p_workspace_id
      and p_status_filter in ('open','skipped','complete') and visibility.group_status = p_status_filter
      and p_batch_filter in ('inBatch','notInBatch')
      and visibility.batch_id = p_active_batch_id
      and visibility.is_in_batch = (p_batch_filter = 'inBatch')
      and (visibility.ship_by_sort_key, visibility.group_id) > (case when p_cursor_sort_key is null or p_cursor_group_id is null then '' else p_cursor_sort_key end, case when p_cursor_sort_key is null or p_cursor_group_id is null then '' else p_cursor_group_id end)
      and (p_ship_by_from is null or visibility.ship_by_sort_key >= '0:' || to_char(p_ship_by_from, 'YYYYMMDD'))
      and (p_ship_by_to is null or visibility.ship_by_sort_key <= '0:' || to_char(p_ship_by_to, 'YYYYMMDD'))
      and (p_ship_by_from is null or visibility.ship_by_sort_key <> '1:')
    order by visibility.ship_by_sort_key asc, visibility.group_id asc
    limit least(greatest(coalesce(p_requested_limit, 50), 1), 50) + 1
  ), page_keys as materialized (
    select * from searched_page_keys
    union all select * from summary_all
    union all select * from summary_status
    union all select * from batch_all
    union all select * from batch_status
  ), hydrated as (
    select page.group_id, page.sort_key, page.sort_value, orders.*, designs.id as design_id, designs.design_text, designs.production_status as design_production_status,
      exists (select 1 from public.batch_items memberships where p_active_batch_id is not null and memberships.workspace_id = p_workspace_id and memberships.batch_id = p_active_batch_id and memberships.order_item_id = orders.id and memberships.status = 'active') as item_is_in_active_batch,
      exists (select 1 from public.batch_items memberships join public.production_batches batches on batches.id = memberships.batch_id and batches.kind = 'printed' where memberships.workspace_id = p_workspace_id and memberships.order_item_id = orders.id and memberships.status = 'active') as item_is_in_printed_batch
    from page_keys page
    join public.order_items orders on orders.workspace_id = p_workspace_id and (case when nullif(btrim(orders.order_number), '') is not null then 'order:' || orders.order_number else 'item:' || orders.id end) = page.group_id
    left join public.designs designs on designs.workspace_id = p_workspace_id and designs.order_item_id = orders.id
  )
  select hydrated.group_id, hydrated.sort_key, (array_agg(hydrated.order_number order by hydrated.created_at, hydrated.id))[1], (array_agg(hydrated.buyer_name order by hydrated.created_at, hydrated.id))[1], case when bool_and(hydrated.status = 'complete') then 'complete' when bool_and(hydrated.status = 'skipped') then 'skipped' when not bool_or(hydrated.status = 'open') then 'archived' else 'open' end, bool_or(hydrated.item_is_in_active_batch), min(hydrated.ship_by_date), min(hydrated.order_date), count(*),
    jsonb_agg(jsonb_build_object('id', hydrated.id, 'status', hydrated.status, 'order_number', hydrated.order_number, 'buyer_name', hydrated.buyer_name, 'listing_id', hydrated.listing_id, 'transaction_id', hydrated.transaction_id, 'imported_color', hydrated.imported_color, 'badge_reel_type_id', hydrated.badge_reel_type_id, 'badge_reel_type_candidate_present', public.retained_badge_reel_type_candidate(hydrated.source_json) -> 'present', 'ship_by_date', hydrated.ship_by_date, 'order_date', hydrated.order_date, 'quantity', hydrated.quantity, 'source_json', jsonb_strip_nulls(jsonb_build_object('marketplace', hydrated.source_json ->> 'marketplace', 'listingTitle', hydrated.source_json ->> 'listingTitle', 'listingImageUrl75x75', hydrated.source_json ->> 'listingImageUrl75x75')), 'revision', hydrated.revision, 'updated_at', hydrated.updated_at, 'updated_by', hydrated.updated_by, 'is_in_active_batch', hydrated.item_is_in_active_batch, 'design_id', hydrated.design_id, 'design_text', coalesce(hydrated.design_text, ''), 'design_production_status', hydrated.design_production_status, 'production_tags', hydrated.production_tags, 'is_in_printed_batch', hydrated.item_is_in_printed_batch, 'listing_key', public.order_item_listing_key(hydrated.source_json, hydrated.listing_id)) order by hydrated.created_at, hydrated.id)
  from hydrated
  group by hydrated.group_id, hydrated.sort_key, hydrated.sort_value
  order by (hydrated.sort_value is null) asc, case when p_sort_direction = 'asc' then hydrated.sort_value end asc, case when p_sort_direction = 'desc' then hydrated.sort_value end desc, case when p_sort_direction = 'asc' then hydrated.group_id end asc, case when p_sort_direction = 'desc' then hydrated.group_id end desc
$$;

revoke all on function public.list_workspace_order_summaries(uuid, uuid, text, text, text, integer, text, text, text, text, date, date)
  from public, anon, authenticated;
grant execute on function public.list_workspace_order_summaries(uuid, uuid, text, text, text, integer, text, text, text, text, date, date)
  to service_role;
