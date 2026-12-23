-- Combined Listings page (December 23, 2026). Additive: two new tables, no
-- changes to existing data.
-- 1. listing_catalog_snapshots keeps the last successful read of each source
--    (ShipStation products, Etsy listings, Amazon listings) so the page opens
--    without calling all three services. A failed read only records its error.
-- 2. listing_marketplace_matches keeps the operator's choice of Etsy listing for
--    an Amazon SKU. A null etsy_listing_id means the product is not on Etsy.
-- Nothing here is sent to Etsy or Amazon.

create table if not exists public.listing_catalog_snapshots (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  source text not null check (source in ('shipstation', 'etsy', 'amazon')),
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  total_available integer check (total_available is null or total_available >= 0),
  fetched_at timestamptz,
  last_attempt_at timestamptz not null default now(),
  last_error text,
  primary key (workspace_id, source)
);

alter table public.listing_catalog_snapshots enable row level security;
revoke all on table public.listing_catalog_snapshots from public, anon, authenticated;
grant all on table public.listing_catalog_snapshots to service_role;

create table if not exists public.listing_marketplace_matches (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  amazon_sku text not null check (btrim(amazon_sku) <> '' and length(amazon_sku) <= 100),
  etsy_listing_id text check (etsy_listing_id is null or etsy_listing_id ~ '^[0-9]{1,20}$'),
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, amazon_sku)
);

alter table public.listing_marketplace_matches enable row level security;
revoke all on table public.listing_marketplace_matches from public, anon, authenticated;
grant all on table public.listing_marketplace_matches to service_role;
