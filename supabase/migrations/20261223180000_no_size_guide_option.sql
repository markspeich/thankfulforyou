-- "None" size guide: for listings with no personalized text (a fixed design only).
-- size_guide_id must reference a real size guide and null already means "use the
-- preset default", so None is kept as its own flag. When the flag is true the
-- size guide id is ignored (and saved as null).
alter table public.designs
  add column if not exists size_guide_none boolean not null default false;

alter table public.presets
  add column if not exists default_size_guide_none boolean not null default false;
