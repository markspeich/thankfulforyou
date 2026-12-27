-- Adds the To-Do type 'graphic_design'. Additive: no existing item changes.
-- New ones go to whoever handles new designs, so todo_people stays as it is.
alter table public.todo_items drop constraint if exists todo_items_type_check;
alter table public.todo_items add constraint todo_items_type_check
  check (type in ('new_design', 'graphic_design', 'app_change', 'other'));
