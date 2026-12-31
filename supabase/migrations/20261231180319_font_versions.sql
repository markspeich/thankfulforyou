-- Keeps every version of a font and lets a Claude project manage font versions (December 31, 2026).
-- Additive: one table, two columns, one trigger. No font, preset or design changes.
-- 1. can_manage_fonts opens /api/fonts to a Claude's existing key: read fonts, upload a new
--    version, go back to an earlier one. It is turned on for Assistant only.
-- 2. font_versions holds one row per version. The fonts row still says which one is used, so
--    going back only points it at an earlier file. display_name is the name at the upload.
-- 3. fonts.version_saved_by is who chose the version in use. The trigger copies it, so a
--    version is recorded by every way of saving a font.

alter table public.todo_people
  add column if not exists can_manage_fonts boolean not null default false;
alter table public.todo_people drop constraint if exists todo_people_font_access_is_for_claude;
alter table public.todo_people add constraint todo_people_font_access_is_for_claude
  check (kind = 'claude' or not can_manage_fonts);

create table if not exists public.font_versions (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  font_id text not null references public.fonts(id) on delete cascade,
  version integer not null check (version > 0),
  display_name text,
  storage_bucket text not null,
  storage_path text not null,
  public_url text,
  file_name text not null,
  file_format text not null check (file_format in ('otf', 'ttf', 'woff', 'woff2')),
  uploaded_by uuid references public.todo_people(id) on delete set null,
  uploaded_at timestamptz not null default now(),
  restored_by uuid references public.todo_people(id) on delete set null,
  restored_at timestamptz,
  unique (font_id, version)
);

alter table public.font_versions enable row level security;
revoke all on table public.font_versions from public, anon, authenticated;
grant all on table public.font_versions to service_role;

alter table public.fonts
  add column if not exists version_saved_by uuid references public.todo_people(id) on delete set null;

-- Versions from before this table. Who uploaded them was never saved.
with files as (
  select objects.name, objects.created_at,
    regexp_match(objects.name, '^workspaces/([^/]+)/fonts/([^/]+)/v([0-9]{1,6})/([^/]+\.(otf|ttf|woff|woff2))$', 'i') as part
  from storage.objects objects
  where objects.bucket_id = 'workspace-fonts'
)
insert into public.font_versions (workspace_id, font_id, version, display_name, storage_bucket, storage_path, public_url, file_name, file_format, uploaded_at)
select fonts.workspace_id, fonts.id, fonts.version, fonts.display_name, fonts.storage_bucket, fonts.storage_path, fonts.public_url, fonts.file_name, fonts.file_format,
  coalesce((select files.created_at from files where files.name = fonts.storage_path), fonts.created_at)
from public.fonts fonts
union all
-- An upload that failed can leave a file behind, so the newest file of a version is the one that was used.
select * from (
  select distinct on (fonts.id, files.part[3]::integer)
    fonts.workspace_id, fonts.id, files.part[3]::integer, null::text, 'workspace-fonts', files.name,
    null::text, -- the app works the address out from the path
    files.part[4], lower(files.part[5]), files.created_at
  from public.fonts fonts
  join files on files.part[1] = fonts.workspace_id::text and files.part[2] = fonts.id and files.part[3]::integer < fonts.version
  order by fonts.id, files.part[3]::integer, files.created_at desc
) earlier
union all
-- Version 1 of the three first fonts comes with the app itself.
select fonts.workspace_id, fonts.id, 1, null, 'workspace-fonts', seed.path, seed.path, seed.file_name, seed.file_format, fonts.created_at
from public.fonts fonts
join (values
  ('candlepin', 'public/fonts/Candlepin-Laser.otf', 'Candlepin-Laser.otf', 'otf'),
  ('skywalk', 'public/fonts/SkywalkLaserRegular.otf', 'SkywalkLaserRegular.otf', 'otf'),
  ('somekind', 'public/fonts/Somekind.ttf', 'Somekind.ttf', 'ttf')
) as seed(id, path, file_name, file_format) on seed.id = fonts.id
where fonts.version > 1
on conflict (font_id, version) do nothing;

create or replace function public.record_font_version()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.version = old.version and new.storage_path = old.storage_path then
    return new;
  end if;
  insert into public.font_versions (workspace_id, font_id, version, display_name, storage_bucket, storage_path, public_url, file_name, file_format, uploaded_by)
  values (new.workspace_id, new.id, new.version, new.display_name, new.storage_bucket, new.storage_path, new.public_url, new.file_name, new.file_format, new.version_saved_by)
  on conflict (font_id, version) do update set restored_by = excluded.uploaded_by, restored_at = now();
  return new;
end;
$$;
revoke all on function public.record_font_version() from public, anon, authenticated;

drop trigger if exists fonts_record_version on public.fonts;
create trigger fonts_record_version
after insert or update on public.fonts
for each row execute function public.record_font_version();

update public.todo_people set can_manage_fonts = true where kind = 'claude' and name = 'Assistant';
