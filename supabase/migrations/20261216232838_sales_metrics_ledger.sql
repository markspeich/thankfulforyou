-- Sales metrics ledger for Business Dashboard & hourly sales sync (additive):
-- 1. Adds public.sales_orders for store-wide Etsy and Amazon order financials
--    (item subtotal as primary revenue, plus shipping, discounts, tax, grand
--    total, refunds, and canceled/shipped status).
-- 2. Adds public.sales_order_items for per-listing and production-line
--    (acrylic vs. 3D printed) breakdowns.
-- 3. Adds public.sales_sync_state for concurrency leases and sync cursors.
-- No existing tables or data are removed.

create table if not exists public.sales_orders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  marketplace text not null check (marketplace in ('etsy', 'amazon')),
  external_order_id text not null,
  order_number text not null,
  order_date timestamptz not null,
  status text not null check (status in ('paid', 'shipped', 'canceled', 'refunded')),
  currency text not null default 'USD',
  subtotal_cents integer not null default 0 check (subtotal_cents >= 0),
  shipping_cents integer not null default 0 check (shipping_cents >= 0),
  discount_cents integer not null default 0 check (discount_cents >= 0),
  tax_cents integer not null default 0 check (tax_cents >= 0),
  grand_total_cents integer not null default 0 check (grand_total_cents >= 0),
  refunded_cents integer not null default 0 check (refunded_cents >= 0),
  item_count integer not null default 0 check (item_count >= 0),
  unit_count integer not null default 0 check (unit_count >= 0),
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sales_orders_workspace_marketplace_external_unique
    unique (workspace_id, marketplace, external_order_id)
);

create index if not exists sales_orders_workspace_date_idx
  on public.sales_orders (workspace_id, order_date desc);

create index if not exists sales_orders_workspace_marketplace_date_idx
  on public.sales_orders (workspace_id, marketplace, order_date desc);

alter table public.sales_orders enable row level security;

revoke all on table public.sales_orders from public, anon, authenticated;
grant select on table public.sales_orders to authenticated;
grant all on table public.sales_orders to service_role;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'sales_orders'
      and policyname = 'sales_orders_select_member'
  ) then
    create policy sales_orders_select_member
      on public.sales_orders
      for select
      to authenticated
      using (
        exists (
          select 1
          from public.workspace_memberships m
          where m.workspace_id = sales_orders.workspace_id
            and m.user_id = (select auth.uid())
        )
      );
  end if;
end;
$$;

create table if not exists public.sales_order_items (
  id uuid primary key default gen_random_uuid(),
  sales_order_id uuid not null references public.sales_orders(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  marketplace text not null check (marketplace in ('etsy', 'amazon')),
  external_line_id text not null,
  listing_id text,
  sku text,
  listing_key text,
  title text not null default '',
  production_method text check (production_method is null or production_method in ('acrylic', 'printed')),
  quantity integer not null default 1 check (quantity > 0),
  unit_price_cents integer not null default 0 check (unit_price_cents >= 0),
  line_total_cents integer not null default 0 check (line_total_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sales_order_items_order_line_unique
    unique (sales_order_id, external_line_id)
);

create index if not exists sales_order_items_workspace_order_idx
  on public.sales_order_items (workspace_id, sales_order_id);

create index if not exists sales_order_items_workspace_listing_idx
  on public.sales_order_items (workspace_id, listing_key);

alter table public.sales_order_items enable row level security;

revoke all on table public.sales_order_items from public, anon, authenticated;
grant select on table public.sales_order_items to authenticated;
grant all on table public.sales_order_items to service_role;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'sales_order_items'
      and policyname = 'sales_order_items_select_member'
  ) then
    create policy sales_order_items_select_member
      on public.sales_order_items
      for select
      to authenticated
      using (
        exists (
          select 1
          from public.workspace_memberships m
          where m.workspace_id = sales_order_items.workspace_id
            and m.user_id = (select auth.uid())
        )
      );
  end if;
end;
$$;

create table if not exists public.sales_sync_state (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  sync_lock_until timestamptz,
  sync_lock_token text,
  etsy_last_synced_at timestamptz,
  amazon_last_synced_at timestamptz,
  backfill_completed_through timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sales_sync_state_lock_pair_check check (
    (sync_lock_until is null and sync_lock_token is null)
    or (
      sync_lock_until is not null
      and sync_lock_token is not null
      and btrim(sync_lock_token) <> ''
    )
  )
);

alter table public.sales_sync_state enable row level security;

revoke all on table public.sales_sync_state from public, anon, authenticated;
grant all on table public.sales_sync_state to service_role;
