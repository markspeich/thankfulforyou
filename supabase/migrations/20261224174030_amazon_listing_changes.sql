-- Editing live Amazon listings (December 24, 2026). Additive: two new tables, no
-- changes to existing data.
-- 1. amazon_listing_changes is both the queue of prepared changes and the permanent
--    change log. `changes` holds the old and new value of each field. A row is prepared
--    ("ready") by any member, and sent only after someone listed in
--    amazon_change_confirmers confirms the revision they reviewed.
-- 2. amazon_change_confirmers lists the members who may send changes to Amazon. It starts
--    empty, so nobody can until a member is added.

create table if not exists public.amazon_listing_changes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  amazon_sku text not null check (btrim(amazon_sku) <> '' and length(amazon_sku) <= 100),
  title text not null default '',
  product_type text not null,
  revision integer not null default 1 check (revision > 0),
  status text not null default 'ready' check (status in ('ready', 'discarded', 'sending', 'accepted', 'applied', 'failed', 'unknown')),
  changes jsonb not null check (jsonb_typeof(changes) = 'array' and jsonb_array_length(changes) > 0),
  issues jsonb not null default '[]'::jsonb check (jsonb_typeof(issues) = 'array'),
  submission_id text,
  created_by uuid,
  created_at timestamptz not null default now(),
  confirmed_by uuid,
  confirmed_at timestamptz,
  checked_at timestamptz,
  applied_at timestamptz
);

create index if not exists amazon_listing_changes_sku_idx
  on public.amazon_listing_changes (workspace_id, amazon_sku, created_at desc);
-- Two changes to one listing are never in flight at the same time.
create unique index if not exists amazon_listing_changes_one_sending_idx
  on public.amazon_listing_changes (workspace_id, amazon_sku) where status = 'sending';

alter table public.amazon_listing_changes enable row level security;
revoke all on table public.amazon_listing_changes from public, anon, authenticated;
grant all on table public.amazon_listing_changes to service_role;

create table if not exists public.amazon_change_confirmers (
  workspace_id uuid not null,
  user_id uuid not null,
  granted_by uuid,
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id),
  foreign key (workspace_id, user_id) references public.workspace_memberships(workspace_id, user_id) on delete cascade
);

alter table public.amazon_change_confirmers enable row level security;
revoke all on table public.amazon_change_confirmers from public, anon, authenticated;
grant all on table public.amazon_change_confirmers to service_role;
