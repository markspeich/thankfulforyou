-- Lets a To-Do comment carry files. Adds one empty column and one function; existing rows stay as they are.
alter table public.todo_files add column if not exists comment_id bigint references public.todo_events(id) on delete set null;
create index if not exists todo_files_comment_idx on public.todo_files (comment_id) where comment_id is not null;

-- Saves a comment together with the files its writer just uploaded for it, or nothing at all.
create or replace function public.todo_add_comment(p_workspace_id uuid, p_item_id uuid, p_person_id uuid, p_text text, p_files jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_kept integer;
begin
  insert into todo_events (workspace_id, item_id, person_id, kind, text) values (p_workspace_id, p_item_id, p_person_id, 'note', p_text) returning id into v_id;
  update todo_files as saved set ready = true, comment_id = v_id, size_bytes = sent.size, thumb_path = sent.thumb_path
  from jsonb_to_recordset(p_files) as sent(id uuid, size bigint, thumb_path text)
  where saved.id = sent.id and saved.workspace_id = p_workspace_id and saved.item_id = p_item_id and saved.person_id = p_person_id and not saved.ready;
  get diagnostics v_kept = row_count;
  if v_kept <> jsonb_array_length(p_files) then raise exception 'A file for this comment is missing.' using errcode = 'P0002'; end if;
  return v_id;
end $$;
revoke all on function public.todo_add_comment(uuid, uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.todo_add_comment(uuid, uuid, uuid, text, jsonb) to service_role;
