-- Uppercase rendering becomes a preset setting. Presets store the default;
-- a design keeps its own value once the operator saves it, and a design with
-- no value yet (null, e.g. a fresh import) follows its preset's default.
-- Additive: adds a defaulted preset column and relaxes designs.uppercase_text
-- to allow null. No rows are removed.

alter table public.presets
  add column if not exists uppercase_text boolean not null default false;

alter table public.designs
  alter column uppercase_text drop not null,
  alter column uppercase_text drop default;

-- Designs that were never saved or completed have not made an uppercase
-- choice; let them follow their preset. No preset has uppercase enabled yet,
-- so this does not change how any design renders today.
update public.designs
set uppercase_text = null
where uppercase_text = false
  and nullif(saved_settings_signature, '') is null
  and nullif(completed_settings_signature, '') is null;
