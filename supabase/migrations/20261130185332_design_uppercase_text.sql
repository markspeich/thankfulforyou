-- Per-design option: render the design text in all uppercase. The operator's
-- typed text is stored unchanged in design_text; this flag only affects layout,
-- preview, analysis, and export geometry.
alter table public.designs
  add column uppercase_text boolean not null default false;
