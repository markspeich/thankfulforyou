-- Three customization types for Amazon alerts (December 24, 2026). Additive: one new
-- empty column, no changes to existing rows.
-- "needs personalization" was yes or no. customization_type says which kind:
--   none        nothing to fill in
--   choices     choices only, usually a color
--   color_text  a color and text
-- Rows saved before this column keep it empty; the app reads their yes as color_text
-- and their no as none.

alter table public.product_customization_settings
  add column if not exists customization_type text
  check (customization_type in ('none', 'choices', 'color_text'));
