-- To-Do list (December 24, 2026). Additive: four new tables, two functions, and one
-- private storage bucket. No changes to existing data.
-- 1. todo_people names everyone who can use the list: signed-in members (user_id) and
--    each Claude (kind 'claude'), which signs in with its own key. Only the key's
--    SHA-256 is kept. handles_type says who gets new items of a type first.
--    can_approve starts false for everyone, and a Claude can never have it.
-- 2. todo_items holds one row per item. approved_by is set only by an approver. An app
--    change cannot be approved, worked on, or handed over for checking without it.
-- 3. todo_events is the notes and history of an item. todo_files lists its files, which
--    are in the private todo-files bucket.

create table if not exists public.todo_people (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (btrim(name) <> '' and length(name) <= 60),
  kind text not null default 'person' check (kind in ('person', 'claude')),
  user_id uuid,
  key_hash text unique check (key_hash ~ '^[0-9a-f]{64}$'),
  can_approve boolean not null default false,
  handles_type text check (handles_type in ('new_design', 'app_change', 'other')),
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, user_id),
  unique (workspace_id, handles_type),
  foreign key (workspace_id, user_id) references public.workspace_memberships(workspace_id, user_id) on delete set null (user_id),
  constraint todo_people_claude_never_approves check (kind = 'person' or not can_approve),
  constraint todo_people_key_is_for_claude check (kind = 'claude' or key_hash is null)
);

create table if not exists public.todo_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  number integer not null check (number > 0),
  type text not null check (type in ('new_design', 'app_change', 'other')),
  title text not null check (btrim(title) <> '' and length(title) <= 200),
  details text not null default '' check (length(details) <= 20000),
  status text not null default 'new' check (status in ('new', 'needs_ok', 'approved', 'in_progress', 'ready_to_check', 'done')),
  priority text not null default 'normal' check (priority in ('high', 'normal', 'low')),
  owner_id uuid not null,
  created_by uuid not null,
  worker_id uuid,
  plan jsonb check (plan is null or jsonb_typeof(plan) = 'object'),
  approved_by uuid,
  approved_at timestamptz,
  revision bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  done_at timestamptz,
  unique (workspace_id, number),
  unique (workspace_id, id),
  foreign key (workspace_id, owner_id) references public.todo_people(workspace_id, id),
  foreign key (workspace_id, created_by) references public.todo_people(workspace_id, id),
  foreign key (workspace_id, worker_id) references public.todo_people(workspace_id, id),
  foreign key (workspace_id, approved_by) references public.todo_people(workspace_id, id),
  constraint todo_items_approval_is_recorded check ((approved_by is null) = (approved_at is null) and (status <> 'approved' or approved_by is not null)),
  constraint todo_items_app_change_needs_approval check (type <> 'app_change' or status not in ('approved', 'in_progress', 'ready_to_check') or approved_by is not null)
);

create table if not exists public.todo_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  item_id uuid not null,
  person_id uuid not null,
  kind text not null check (kind in ('note', 'change')),
  text text not null check (btrim(text) <> '' and length(text) <= 20000),
  created_at timestamptz not null default now(),
  foreign key (workspace_id, item_id) references public.todo_items(workspace_id, id) on delete cascade,
  foreign key (workspace_id, person_id) references public.todo_people(workspace_id, id)
);
create index if not exists todo_events_item_idx on public.todo_events (workspace_id, item_id, id);

create table if not exists public.todo_files (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  item_id uuid not null,
  person_id uuid not null,
  name text not null check (btrim(name) <> '' and length(name) <= 200),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  path text not null unique,
  thumb_path text,
  ready boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, item_id) references public.todo_items(workspace_id, id) on delete cascade,
  foreign key (workspace_id, person_id) references public.todo_people(workspace_id, id)
);
create index if not exists todo_files_item_idx on public.todo_files (workspace_id, item_id, created_at);

alter table public.todo_people enable row level security;
alter table public.todo_items enable row level security;
alter table public.todo_events enable row level security;
alter table public.todo_files enable row level security;
revoke all on table public.todo_people, public.todo_items, public.todo_events, public.todo_files from public, anon, authenticated;
grant all on table public.todo_people, public.todo_items, public.todo_events, public.todo_files to service_role;

insert into storage.buckets (id, name, public, file_size_limit)
values ('todo-files', 'todo-files', false, 52428800)
on conflict (id) do nothing;

-- Adds an item with the next number and its first history line.
create or replace function public.todo_create_item(p_workspace_id uuid, p_person_id uuid, p_type text, p_title text, p_details text, p_priority text, p_owner_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('todo_items:' || p_workspace_id::text, 0));
  insert into todo_items (workspace_id, number, type, title, details, priority, owner_id, created_by)
  values (p_workspace_id, (select coalesce(max(number), 0) + 1 from todo_items where workspace_id = p_workspace_id), p_type, p_title, p_details, p_priority, p_owner_id, p_person_id)
  returning id into v_id;
  insert into todo_events (workspace_id, item_id, person_id, kind, text) values (p_workspace_id, v_id, p_person_id, 'change', 'Added this.');
  return v_id;
end $$;

-- Saves an item's new values with their history lines, or nothing at all. Returns false
-- when somebody else changed the item first. Only a person who may approve can set an approval.
create or replace function public.todo_save_item(p_workspace_id uuid, p_item_id uuid, p_person_id uuid, p_revision bigint, p_values jsonb, p_events jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_old todo_items; v_new todo_items;
begin
  select * into v_old from todo_items where workspace_id = p_workspace_id and id = p_item_id for update;
  if not found or v_old.revision <> p_revision then return false; end if;
  v_new := jsonb_populate_record(v_old, p_values);
  if v_new.approved_by is not null and (v_new.approved_by, v_new.approved_at) is distinct from (v_old.approved_by, v_old.approved_at)
    and not exists (select 1 from todo_people where workspace_id = p_workspace_id and id = p_person_id and id = v_new.approved_by and can_approve) then
    raise exception 'This person cannot approve to-do items.' using errcode = '42501';
  end if;
  update todo_items set
    type = v_new.type, title = v_new.title, details = v_new.details, status = v_new.status, priority = v_new.priority,
    owner_id = v_new.owner_id, worker_id = v_new.worker_id, plan = nullif(v_new.plan, 'null'::jsonb),
    approved_by = v_new.approved_by, approved_at = v_new.approved_at,
    done_at = case when v_new.status <> 'done' then null when v_old.status = 'done' then v_old.done_at else now() end,
    revision = v_old.revision + 1, updated_at = now()
  where workspace_id = p_workspace_id and id = p_item_id;
  insert into todo_events (workspace_id, item_id, person_id, kind, text)
  select p_workspace_id, p_item_id, p_person_id, event->>'kind', event->>'text' from jsonb_array_elements(p_events) with ordinality as list(event, position) order by position;
  return true;
end $$;

revoke all on function public.todo_create_item(uuid, uuid, text, text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.todo_save_item(uuid, uuid, uuid, bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.todo_create_item(uuid, uuid, text, text, text, text, uuid) to service_role;
grant execute on function public.todo_save_item(uuid, uuid, uuid, bigint, jsonb, jsonb) to service_role;
