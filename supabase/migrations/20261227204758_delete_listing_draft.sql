-- Deleting an Amazon draft that was never sent to Amazon. Additive: one new function, no existing data changes.
-- Returns false when the draft changed. Its photos, checks and saved work go with it. The caller deletes the photo files.
-- A send claims the same draft row, so a draft can't be deleted while it is being sent, or sent after it is deleted.
create function public.delete_listing_draft_atomic(p_workspace_id uuid, p_draft_id uuid, p_revision bigint)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.listing_drafts where id = p_draft_id and workspace_id = p_workspace_id and revision = p_revision for update;
  if not found then return false; end if;
  -- 'running' and 'unknown' mean that Amazon may have it. A listing status from Amazon means that it does.
  if exists (select 1 from public.listing_amazon_production_attempts where workspace_id = p_workspace_id and draft_id = p_draft_id
    and ((action in ('submit', 'submit_images') and status in ('accepted', 'unknown', 'running')) or status in ('inactive', 'buyable'))) then
    raise exception 'This draft was sent to Amazon, or may have been, so it can''t be deleted.' using errcode = 'P0001';
  end if;
  -- A check that stopped without an answer would keep the draft locked. claim_listing_amazon_production uses the same limit.
  delete from public.listing_amazon_production_attempts where workspace_id = p_workspace_id and draft_id = p_draft_id and status = 'running' and created_at < now() - interval '5 minutes';
  if exists (select 1 from public.listing_amazon_production_attempts where workspace_id = p_workspace_id and draft_id = p_draft_id and status = 'running') then
    raise exception 'A check with Amazon is still running for this draft. Wait a few minutes, then try again.' using errcode = 'P0001';
  end if;
  delete from public.listing_drafts where id = p_draft_id and workspace_id = p_workspace_id;
  return true;
end $$;
revoke all on function public.delete_listing_draft_atomic(uuid, uuid, bigint) from public, anon, authenticated;
grant execute on function public.delete_listing_draft_atomic(uuid, uuid, bigint) to service_role;
