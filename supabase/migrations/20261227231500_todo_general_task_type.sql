-- Adds the To-Do type 'general_task' and gives new ones to the Assistant. No existing
-- item changes. Apply this before the app version that offers the type.
alter table public.todo_items drop constraint if exists todo_items_type_check;
alter table public.todo_items add constraint todo_items_type_check
  check (type in ('new_design', 'graphic_design', 'app_change', 'general_task', 'other'));

alter table public.todo_people drop constraint if exists todo_people_handles_type_check;
alter table public.todo_people add constraint todo_people_handles_type_check
  check (handles_type in ('new_design', 'app_change', 'general_task', 'other'));

update public.todo_people set handles_type = 'general_task'
  where kind = 'claude' and name = 'Assistant' and handles_type is null;
