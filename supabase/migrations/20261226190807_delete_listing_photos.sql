-- Deleting photos from an Amazon draft. Additive: no existing draft or photo changes.
-- An Etsy photo stays, marked as removed, so it can be put back. Uploaded and prepared photos are deleted for good.
alter table public.listing_assets add column if not exists removed_at timestamptz;

-- Returns null when the draft changed, otherwise the photo's kind and file. The caller deletes the file of a photo that is gone.
-- p_off_amazon says the caller made sure that no Amazon listing of this draft shows the photo.
create function public.delete_listing_asset_atomic(p_workspace_id uuid, p_draft_id uuid, p_revision bigint, p_asset_id uuid, p_off_amazon boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_details jsonb; v_asset public.listing_assets;
begin
  select amazon_production_details into v_details from public.listing_drafts where id = p_draft_id and workspace_id = p_workspace_id and revision = p_revision for update;
  if not found then return null; end if;
  select * into v_asset from public.listing_assets where id = p_asset_id and draft_id = p_draft_id and workspace_id = p_workspace_id and removed_at is null;
  if not found then raise exception 'That photo is not in this draft any more. Reload the draft.' using errcode = 'P0001'; end if;
  if v_asset.main then raise exception 'Choose another main image and save the draft first.' using errcode = 'P0001'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(nullif(v_details->'colors'->'items', 'null'::jsonb), '[]'::jsonb)) item where item->>'imageId' = p_asset_id::text) then
    raise exception 'A variation uses this photo as its main photo. Choose another one there and save the draft first.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.listing_assets where draft_id = p_draft_id and workspace_id = p_workspace_id and removed_at is null and id <> p_asset_id) then
    raise exception 'The last photo of a listing cannot be deleted.' using errcode = 'P0001';
  end if;
  if p_off_amazon is not true and exists (select 1 from public.listing_amazon_production_attempts where workspace_id = p_workspace_id and draft_id = p_draft_id and action = 'submit' and status in ('accepted', 'unknown')) then
    raise exception 'This draft is on Amazon, so the photo has to be checked there first.' using errcode = 'P0001';
  end if;
  if v_asset.kind = 'original' then
    update public.listing_assets set removed_at = now(), selected = false, approved = false, updated_at = now() where id = p_asset_id;
  else
    delete from public.listing_assets where id = p_asset_id;
  end if;
  update public.listing_drafts set revision = revision + 1, updated_at = now() where id = p_draft_id and workspace_id = p_workspace_id;
  return jsonb_build_object('kind', v_asset.kind, 'storageBucket', v_asset.storage_bucket, 'storagePath', v_asset.storage_path);
end $$;
revoke all on function public.delete_listing_asset_atomic(uuid, uuid, bigint, uuid, boolean) from public, anon, authenticated;
grant execute on function public.delete_listing_asset_atomic(uuid, uuid, bigint, uuid, boolean) to service_role;

-- Puts a removed Etsy photo back in the draft, not included yet. Returns false when the draft changed.
create function public.restore_listing_asset_atomic(p_workspace_id uuid, p_draft_id uuid, p_revision bigint, p_asset_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.listing_drafts where id = p_draft_id and workspace_id = p_workspace_id and revision = p_revision for update;
  if not found then return false; end if;
  update public.listing_assets set removed_at = null, selected = false, main = false, approved = false, updated_at = now()
    where id = p_asset_id and draft_id = p_draft_id and workspace_id = p_workspace_id and kind = 'original' and removed_at is not null;
  if not found then raise exception 'That Etsy photo is already in the Amazon photos. Reload the draft.' using errcode = 'P0001'; end if;
  update public.listing_drafts set revision = revision + 1, updated_at = now() where id = p_draft_id and workspace_id = p_workspace_id;
  return true;
end $$;
revoke all on function public.restore_listing_asset_atomic(uuid, uuid, bigint, uuid) from public, anon, authenticated;
grant execute on function public.restore_listing_asset_atomic(uuid, uuid, bigint, uuid) to service_role;
