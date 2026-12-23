begin;
-- Service-only reader. Authentication still runs in epp-training for every request.
create or replace function public.epp_training_sync_state(p_actor uuid,p_club text,p_since text default null)
returns jsonb language sql stable security invoker set search_path=pg_catalog,public as $$
  with actor as (
    select a.id,a.role,a.club_code,s.id as shooter_id,s.display_name
    from public.app_accounts a left join public.shooters s on s.linked_user_id=a.id
    where a.id=p_actor and a.club_code=p_club and a.active and a.deleted_at is null and a.membership_approved
  ), items as materialized (
    select t.kind,t.entity_id,t.data,t.updated_at,t.revision from public.training_entities t,actor a where a.role<>'schutter' and t.club_code=a.club_code
    union all
    select t.kind,t.entity_id,t.data,t.updated_at,t.revision from public.epp_personal_training_entities t,actor a where a.role='schutter' and t.account_id=a.id
  ), stamp as (
    select md5(p_actor::text||':'||p_club||':'||coalesce((select role from actor),'')||':'||coalesce((select display_name from actor),'')||':'||coalesce(string_agg(kind||':'||entity_id||':'||revision::text||':'||updated_at::text,',' order by kind,entity_id),'')) version from items
  )
  select case when not exists(select 1 from actor) then jsonb_build_object('ok',false,'error','geen_toegang')
    when p_since=version then jsonb_build_object('ok',true,'notModified',true,'version',version)
    else jsonb_build_object('ok',true,'version',version,'entities',coalesce((select jsonb_agg(jsonb_build_object('kind',kind,'id',entity_id,'data',data) order by kind,entity_id) from items),'[]'::jsonb)) end from stamp;
$$;
revoke all on function public.epp_training_sync_state(uuid,text,text) from public,anon,authenticated;
grant execute on function public.epp_training_sync_state(uuid,text,text) to service_role;
notify pgrst,'reload schema';
commit;
