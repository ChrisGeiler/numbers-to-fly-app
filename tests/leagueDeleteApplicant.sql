-- All fixtures roll back. No Auth account or real applicant is deleted.
begin;
set local statement_timeout='20s';
select set_config('league.delete_user',gen_random_uuid()::text,true);
insert into auth.users(id,email) values(current_setting('league.delete_user')::uuid,'delete-applicant-test@example.invalid');
select set_config('request.jwt.claims',json_build_object(
  'sub',current_setting('league.delete_user'),'email','delete-applicant-test@example.invalid','role','authenticated')::text,true);
set local role authenticated;
insert into public.league_registrations(user_id,public_name,region)
values(current_setting('league.delete_user')::uuid,'Delete applicant test','SQPC');
do $$ begin
  begin
    perform public.league_delete_applicant(current_setting('league.delete_user')::uuid);
    raise exception 'Competitor deleted applicant';
  exception when raise_exception then if sqlerrm<>'Owner access required' then raise; end if; end;
  if has_table_privilege('authenticated','public.league_registrations','delete')
    or has_function_privilege('anon','public.league_delete_applicant(uuid)','execute')
  then raise exception 'Delete access exposed'; end if;
end $$;
reset role;
select set_config('request.jwt.claims',json_build_object(
  'sub',current_setting('league.delete_user'),'email',
  (select email from public.app_access where role='owner' limit 1),'role','authenticated')::text,true);
set local role authenticated;
select public.league_delete_applicant(current_setting('league.delete_user')::uuid);
reset role;
do $$ begin
  if exists(select 1 from public.league_registrations where user_id=current_setting('league.delete_user')::uuid)
    or exists(select 1 from league_private.registration_notifications where registration_id=current_setting('league.delete_user')::uuid)
    or not exists(select 1 from auth.users where id=current_setting('league.delete_user')::uuid)
  then raise exception 'Pending delete did not preserve Auth or clear application notifications'; end if;
end $$;
set local role authenticated;
insert into public.league_registrations(user_id,public_name,region)
values(current_setting('league.delete_user')::uuid,'Register again','SQPC');
select public.league_review_registration(current_setting('league.delete_user')::uuid,'approved','');
do $$ begin
  begin
    perform public.league_delete_applicant(current_setting('league.delete_user')::uuid);
    raise exception 'Approved applicant deleted';
  exception when raise_exception then
    if sqlerrm<>'Only pending or declined applicants can be deleted. Refresh registrations' then raise; end if;
  end;
end $$;
select public.league_review_registration(current_setting('league.delete_user')::uuid,'rejected','');
select public.league_delete_applicant(current_setting('league.delete_user')::uuid);
reset role;
do $$ begin
  if exists(select 1 from public.league_registrations where user_id=current_setting('league.delete_user')::uuid)
    or not exists(select 1 from auth.users where id=current_setting('league.delete_user')::uuid)
  then raise exception 'Declined delete failed or Auth removed'; end if;
end $$;
rollback;
select 'Delete-applicant access and re-registration checks passed; fixtures rolled back' as result;
