-- Amazon alerts (December 24, 2026). Additive: two new tables, no changes to
-- existing data.
-- 1. workspace_alerts holds one row for each problem that is still true: an Amazon
--    listing that got worse, or an open Amazon order without personalization. The
--    primary key is what keeps an hourly check from raising the same alert twice.
--    A row is deleted once its problem is gone, so it can be raised again later.
-- 2. product_customization_settings says whether a product needs personalization.
--    The key is "etsy:<listing id>" when the product has an Etsy listing, so a draft
--    and every Amazon SKU of that design share one answer, otherwise "sku:<Amazon SKU>".
--    No row means nobody has answered yet.

create table if not exists public.workspace_alerts (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  alert_key text not null check (btrim(alert_key) <> ''),
  kind text not null check (kind in ('listing_not_buyable', 'listing_not_in_search', 'listing_removed', 'listing_problem', 'order_personalization')),
  subject text not null,
  title text not null default '',
  message text not null default '',
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now(),
  dismissed_at timestamptz,
  dismissed_by uuid,
  primary key (workspace_id, alert_key)
);

alter table public.workspace_alerts enable row level security;
revoke all on table public.workspace_alerts from public, anon, authenticated;
grant all on table public.workspace_alerts to service_role;

create table if not exists public.product_customization_settings (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  product_key text not null check (product_key ~ '^(etsy|sku):.+$'),
  needs_customization boolean not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, product_key)
);

alter table public.product_customization_settings enable row level security;
revoke all on table public.product_customization_settings from public, anon, authenticated;
grant all on table public.product_customization_settings to service_role;
