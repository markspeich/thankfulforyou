-- Photo updates for listings already on Amazon get their own attempts, so every change
-- is previewed, confirmed, and kept in the history. Creation rules do not change.
alter table public.listing_amazon_production_attempts drop constraint listing_amazon_production_attempts_action_check;
alter table public.listing_amazon_production_attempts add constraint listing_amazon_production_attempts_action_check
 check(action in ('validate','submit','reconcile','validate_images','submit_images'));
create or replace function public.claim_listing_amazon_production(p_workspace_id uuid,p_draft_id uuid,p_revision bigint,p_action text,p_payload_hash text,p_seller_id text,p_sku text default null)
returns uuid language plpgsql security invoker set search_path=public as $$
declare attempt_id uuid; v_sku text := coalesce(nullif(trim(p_sku),''),'TFY-'||replace(p_draft_id::text,'-',''));
begin
 if p_action not in ('validate','submit','reconcile','validate_images','submit_images') or nullif(trim(p_seller_id),'') is null then raise exception 'Invalid production operation.' using errcode='P0001'; end if;
 perform 1 from public.listing_drafts where workspace_id=p_workspace_id and id=p_draft_id and revision=p_revision for update;
 if not found then raise exception 'Draft changed or was not found.' using errcode='P0001'; end if;
 update public.listing_amazon_production_attempts set status=case when action in ('submit','submit_images') then 'unknown' else 'failed' end,completed_at=now(),issues='[{"code":"TIMEOUT","severity":"ERROR","message":"Previous operation did not finish. Check Amazon status before continuing."}]'
 where workspace_id=p_workspace_id and draft_id=p_draft_id and seller_id=p_seller_id and status='running' and created_at<now()-interval '5 minutes';
 if exists(select 1 from public.listing_amazon_production_attempts where draft_id=p_draft_id and seller_id=p_seller_id and status='running') then raise exception 'A production operation is already running.' using errcode='P0001'; end if;
 if p_action='submit' then
  if exists(select 1 from public.listing_amazon_production_attempts where draft_id=p_draft_id and seller_id=p_seller_id and action='submit' and status in ('accepted','unknown')) then raise exception 'A production submission was already accepted or has an uncertain outcome. Check Amazon status; do not replay it.' using errcode='P0001'; end if;
  if (select status from public.listing_amazon_production_attempts where workspace_id=p_workspace_id and draft_id=p_draft_id and seller_id=p_seller_id and revision=p_revision and payload_hash=p_payload_hash and action='validate' and sku=v_sku order by created_at desc limit 1) is distinct from 'checked' then raise exception 'Run a successful production preview for this saved revision first.' using errcode='P0001'; end if;
  if exists(select 1 from public.listing_amazon_production_attempts where workspace_id=p_workspace_id and seller_id=p_seller_id and draft_id<>p_draft_id and sku=v_sku and action='submit' and status in ('accepted','unknown','running')) then raise exception 'Another draft already used this SKU on Amazon. Give this Etsy listing its own SKU.' using errcode='P0001'; end if;
 end if;
 if p_action in ('validate_images','submit_images') and not exists(select 1 from public.listing_amazon_production_attempts where workspace_id=p_workspace_id and draft_id=p_draft_id and seller_id=p_seller_id and sku=v_sku and action='submit' and status in ('accepted','unknown')) then raise exception 'This draft has not been sent to Amazon yet.' using errcode='P0001'; end if;
 if p_action='submit_images' and (select status from public.listing_amazon_production_attempts where workspace_id=p_workspace_id and draft_id=p_draft_id and seller_id=p_seller_id and revision=p_revision and payload_hash=p_payload_hash and action='validate_images' and sku=v_sku order by created_at desc limit 1) is distinct from 'checked' then raise exception 'Preview these photos again before sending them.' using errcode='P0001'; end if;
 insert into public.listing_amazon_production_attempts(workspace_id,draft_id,revision,seller_id,sku,payload_hash,action,status) values(p_workspace_id,p_draft_id,p_revision,p_seller_id,v_sku,p_payload_hash,p_action,'running') returning id into attempt_id;
 return attempt_id;
end $$;
revoke all on function public.claim_listing_amazon_production(uuid,uuid,bigint,text,text,text,text) from public,anon,authenticated;
grant execute on function public.claim_listing_amazon_production(uuid,uuid,bigint,text,text,text,text) to service_role;
