-- Adds the To-Do type 'marketing' and gives new ones to Marketing. No existing item
-- changes. Apply this before the app version that offers the type.
alter table public.todo_items drop constraint if exists todo_items_type_check;
alter table public.todo_items add constraint todo_items_type_check
  check (type in ('new_design', 'graphic_design', 'app_change', 'general_task', 'marketing', 'other'));

alter table public.todo_people drop constraint if exists todo_people_handles_type_check;
alter table public.todo_people add constraint todo_people_handles_type_check
  check (handles_type in ('new_design', 'app_change', 'general_task', 'marketing', 'other'));

update public.todo_people set handles_type = 'marketing'
  where kind = 'claude' and name = 'Marketing' and handles_type is null;
