-- Customer preview pictures from Amazon Custom archives, saved during Amazon import.
-- Private: only the server service role writes objects and signs short-lived URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('amazon-customization-previews', 'amazon-customization-previews', false, 5242880, array['image/jpeg','image/png'])
on conflict (id) do nothing;
