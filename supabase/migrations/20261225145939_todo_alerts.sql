-- When the next alert to a Claude goes out. Set by the first edit and shared by the ones that
-- follow it; empty when none is waiting. Adds one empty column; existing rows stay as they are.
alter table public.todo_people add column if not exists alert_due_at timestamptz;
