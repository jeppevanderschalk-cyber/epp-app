begin;
do $$
declare a record;r jsonb;expected jsonb;v text;personal uuid;club text;
begin
  for a in select id,club_code,role from public.app_accounts where active and deleted_at is null and membership_approved loop
    r:=public.epp_training_sync_state(a.id,a.club_code);
    if a.role='schutter' then
      select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'id',entity_id,'data',data) order by kind,entity_id),'[]'::jsonb) into expected from public.epp_personal_training_entities where account_id=a.id;
      personal:=a.id;club:=a.club_code;
    else
      select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'id',entity_id,'data',data) order by kind,entity_id),'[]'::jsonb) into expected from public.training_entities where club_code=a.club_code;
    end if;
    assert r->'entities'=expected,'conditional protocol preserves all scoped entities';
    assert public.epp_training_sync_state(a.id,a.club_code,r->>'version')->>'notModified'='true','unchanged read';
    assert public.epp_training_sync_state(a.id,'not-their-club')->>'ok'='false','foreign club rejected';
  end loop;
  assert personal is not null,'personal test account exists';
  v:=public.epp_training_sync_state(personal,club)->>'version';
  insert into public.epp_personal_training_entities(account_id,kind,entity_id,data,updated_by) values(personal,'meta','egress-test','{"preserve":true}',personal);
  assert public.epp_training_sync_state(personal,club,v)->>'notModified' is null,'insert detected';
  v:=public.epp_training_sync_state(personal,club)->>'version';
  update public.epp_personal_training_entities set data='{"preserve":false}',revision=revision+1 where account_id=personal and entity_id='egress-test';
  assert public.epp_training_sync_state(personal,club,v)->>'notModified' is null,'same-timestamp revision detected';
  v:=public.epp_training_sync_state(personal,club)->>'version';
  delete from public.epp_personal_training_entities where account_id=personal and entity_id='egress-test';
  assert public.epp_training_sync_state(personal,club,v)->>'notModified' is null,'deletion detected';
  assert not has_function_privilege('anon','public.epp_training_sync_state(uuid,text,text)','execute'),'browser cannot bypass account authentication';
end $$;

rollback;
