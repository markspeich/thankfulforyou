-- Lets a To-Do item be closed as not needed. Additive: one empty column and an updated save
-- function; no existing item changes. A closed item has the status done, so everything that
-- skips finished items skips it too. closed_by says who closed it, and done_at says when.
alter table public.todo_items add column if not exists closed_by uuid;
alter table public.todo_items drop constraint if exists todo_items_closed_by_fkey;
alter table public.todo_items add constraint todo_items_closed_by_fkey
  foreign key (workspace_id, closed_by) references public.todo_people(workspace_id, id);
alter table public.todo_items drop constraint if exists todo_items_closed_is_done;
alter table public.todo_items add constraint todo_items_closed_is_done check (closed_by is null or status = 'done');

-- The same function as before, except that it also saves closed_by, and clears it when an item
-- is not done any more.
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
    closed_by = case when v_new.status = 'done' then v_new.closed_by end,
    revision = v_old.revision + 1, updated_at = now()
  where workspace_id = p_workspace_id and id = p_item_id;
  insert into todo_events (workspace_id, item_id, person_id, kind, text)
  select p_workspace_id, p_item_id, p_person_id, event->>'kind', event->>'text' from jsonb_array_elements(p_events) with ordinality as list(event, position) order by position;
  return true;
end $$;
revoke all on function public.todo_save_item(uuid, uuid, uuid, bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.todo_save_item(uuid, uuid, uuid, bigint, jsonb, jsonb) to service_role;
