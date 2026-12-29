-- Editing live Etsy listings (To-Do item 59, December 29, 2026). Additive: two new
-- tables, no changes to existing data. They work like amazon_listing_changes and
-- amazon_change_confirmers.
-- 1. etsy_listing_changes is both the queue of prepared changes and the permanent change
--    log. Etsy has no undo, so the old values kept here are what a change can go back to.
--    `incomplete` is for a change that takes several requests and stopped partway.
-- 2. etsy_change_confirmers lists the members who may send changes to Etsy. It starts with
--    the people who can already confirm ad changes, which is only the operator.

create table if not exists public.etsy_listing_changes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  etsy_listing_id text not null check (etsy_listing_id ~ '^[0-9]{1,20}$'),
  title text not null default '',
  revision integer not null default 1 check (revision > 0),
  status text not null default 'ready' check (status in ('ready', 'discarded', 'sending', 'accepted', 'applied', 'incomplete', 'failed', 'unknown')),
  changes jsonb not null check (jsonb_typeof(changes) = 'array' and jsonb_array_length(changes) > 0),
  issues jsonb not null default '[]'::jsonb check (jsonb_typeof(issues) = 'array'),
  created_by uuid,
  created_at timestamptz not null default now(),
  confirmed_by uuid,
  confirmed_at timestamptz,
  checked_at timestamptz,
  applied_at timestamptz
);

create index if not exists etsy_listing_changes_listing_idx
  on public.etsy_listing_changes (workspace_id, etsy_listing_id, created_at desc);
create index if not exists etsy_listing_changes_open_idx
  on public.etsy_listing_changes (workspace_id, status) where status in ('ready', 'sending', 'accepted', 'unknown');
-- Two changes to one listing are never in flight at the same time.
create unique index if not exists etsy_listing_changes_one_sending_idx
  on public.etsy_listing_changes (workspace_id, etsy_listing_id) where status = 'sending';

alter table public.etsy_listing_changes enable row level security;
revoke all on table public.etsy_listing_changes from public, anon, authenticated;
grant all on table public.etsy_listing_changes to service_role;

create table if not exists public.etsy_change_confirmers (
  workspace_id uuid not null,
  user_id uuid not null,
  granted_by uuid,
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id),
  foreign key (workspace_id, user_id) references public.workspace_memberships(workspace_id, user_id) on delete cascade
);

alter table public.etsy_change_confirmers enable row level security;
revoke all on table public.etsy_change_confirmers from public, anon, authenticated;
grant all on table public.etsy_change_confirmers to service_role;

insert into public.etsy_change_confirmers (workspace_id, user_id)
select confirmer.workspace_id, confirmer.user_id
from public.amazon_ads_confirmers confirmer
join public.workspace_memberships member using (workspace_id, user_id)
on conflict do nothing;
