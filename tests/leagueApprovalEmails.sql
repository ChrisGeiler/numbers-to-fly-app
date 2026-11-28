-- All fixtures and the HTTP transport stub roll back. No mail leaves this test.
begin;
set local statement_timeout='20s';
do $$ declare example record; greeting text; begin
  for example in select * from (values
    ('Chris Geiler','Hi Chris,'),
    (E'  \tCharleen Herrmann  ','Hi Charleen,'),
    ('Anne-Marie Smith','Hi Anne-Marie,'),
    ('Élodie Martin','Hi Élodie,'),
    ('V-Man','Hi V-Man,'),
    ('   ','Hi there,'),
    (null::text,'Hi there,')
  ) as cases(full_name,expected) loop
    greeting:=split_part(league_private.approval_welcome_email(
      example.full_name,'test@example.invalid','Oz League <ozleague@flywithcruza.com>')->>'text',E'\n',1);
    if greeting is distinct from example.expected then raise exception 'Incorrect first-name greeting: %',greeting; end if;
  end loop;
end $$;
select set_config('league.approval_user',gen_random_uuid()::text,true);
insert into auth.users(id,email,email_confirmed_at) values
  (current_setting('league.approval_user')::uuid,'confirmed-competitor@example.invalid',now());
select set_config('request.jwt.claims',json_build_object(
  'sub',current_setting('league.approval_user'),'email','registration-field@example.invalid','role','authenticated')::text,true);
set local role authenticated;
insert into public.league_registrations(user_id,public_name,region)
values(current_setting('league.approval_user')::uuid,'Welcome <competitor>','SQPC');
reset role;
do $$ begin
  if exists(select 1 from league_private.registration_notifications
    where registration_id=current_setting('league.approval_user')::uuid and kind='competitor_approved')
  then raise exception 'Welcome queued before approval'; end if;
end $$;
select set_config('request.jwt.claims',json_build_object(
  'sub',current_setting('league.approval_user'),'email',
  (select email from public.app_access where role='owner' limit 1),'role','authenticated')::text,true);
set local role authenticated;
select public.league_review_registration(current_setting('league.approval_user')::uuid,'approved','Welcome');
select public.league_review_registration(current_setting('league.approval_user')::uuid,'approved','Welcome again');
reset role;
do $$ declare mail jsonb; begin
  select payload into strict mail from league_private.registration_notifications
  where registration_id=current_setting('league.approval_user')::uuid and kind='competitor_approved';
  if mail->'to'<>'["confirmed-competitor@example.invalid"]'::jsonb
    or mail->>'text' not like '%discounted remote coaching to help build the next generation of Performance Flyers in Australia.%'
    or mail->>'text' not like '%For $20 we''ll do a video call to go over your track and work out how to make improvements.%'
    or mail->>'text' like '%A$30%'
    or mail->>'text' not like '%https://numbers.flywithcruza.com/ozleague/#enter%'
    or mail->>'text' not like '%within the round dates%'
    or mail->>'text' not like '%Coaching is optional%'
    or mail->>'reply_to'<>'flywithcruza@gmail.com'
    or (select count(*) from league_private.registration_notifications
      where registration_id=current_setting('league.approval_user')::uuid)<>2
  then raise exception 'Incorrect welcome content, recipient or duplicate'; end if;
  if has_table_privilege('authenticated','league_private.registration_email_settings','update')
    or has_function_privilege('authenticated','league_private.approval_welcome_email(text,text,text)','execute')
    or has_function_privilege('anon','league_private.queue_approval_welcome_email()','execute')
  then raise exception 'Welcome email internals exposed'; end if;
end $$;

create temp table approval_mail_calls(payload jsonb);
create or replace function league_private.send_registration_email(payload jsonb,api_key text,notification_id uuid)
returns integer language plpgsql set search_path='' as $$
begin
  insert into pg_temp.approval_mail_calls values(payload);
  return 200;
end $$;
update league_private.registration_notifications set next_attempt_at=now()+interval '1 day'
where registration_id<>current_setting('league.approval_user')::uuid or kind<>'competitor_approved';
do $$ begin
  if not exists(select 1 from vault.secrets where name='oz_league_resend_api_key') then
    perform vault.create_secret('re_test_placeholder','oz_league_resend_api_key');
  end if;
end $$;
update league_private.registration_email_settings set approvals_enabled=false;
select league_private.deliver_registration_notifications();
do $$ begin
  if exists(select 1 from pg_temp.approval_mail_calls)
    or exists(select 1 from league_private.registration_notifications
      where registration_id=current_setting('league.approval_user')::uuid and kind='competitor_approved' and attempts<>0)
  then raise exception 'Welcome sent before sender enabled'; end if;
end $$;
update league_private.registration_email_settings set approvals_enabled=true;
select league_private.deliver_registration_notifications();
select league_private.deliver_registration_notifications();
do $$ begin
  if (select count(*) from pg_temp.approval_mail_calls)<>1
    or not exists(select 1 from league_private.registration_notifications
      where registration_id=current_setting('league.approval_user')::uuid and kind='competitor_approved'
        and attempts=1 and accepted_at is not null)
  then raise exception 'Approved welcome not delivered exactly once'; end if;
end $$;
-- If approval is withdrawn before delivery, do not send a stale welcome.
update league_private.registration_notifications set accepted_at=null,next_attempt_at=now()
where registration_id=current_setting('league.approval_user')::uuid and kind='competitor_approved';
update public.league_registrations set status='rejected'
where user_id=current_setting('league.approval_user')::uuid;
select league_private.deliver_registration_notifications();
do $$ begin
  if (select count(*) from pg_temp.approval_mail_calls)<>1
    or not exists(select 1 from league_private.registration_notifications
      where registration_id=current_setting('league.approval_user')::uuid and kind='competitor_approved'
        and failure='Approval withdrawn before delivery')
  then raise exception 'Withdrawn approval still sent'; end if;
end $$;
rollback;
select 'Approval email checks passed; fixtures and transport stub rolled back' as result;
