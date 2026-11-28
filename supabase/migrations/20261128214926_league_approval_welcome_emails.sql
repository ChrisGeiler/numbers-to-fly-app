-- Keep welcome mail in the same private, durable delivery queue. Existing
-- registrations are not backfilled and approvals stay independent of delivery.
alter table league_private.registration_notifications
  add column kind text not null default 'organiser_registration'
    check (kind in ('organiser_registration','competitor_approved'));
alter table league_private.registration_notifications
  drop constraint registration_notifications_registration_id_key;
alter table league_private.registration_notifications
  add constraint registration_notifications_registration_kind_key unique(registration_id,kind);

create table league_private.registration_email_settings (
  singleton boolean primary key default true check (singleton),
  approval_sender text not null default 'Oz League <ozleague@flywithcruza.com>',
  approvals_enabled boolean not null default false
);
alter table league_private.registration_email_settings enable row level security;
revoke all on league_private.registration_email_settings from public,anon,authenticated,service_role;
insert into league_private.registration_email_settings(singleton) values(true);

create function league_private.approval_welcome_email(competitor_name text, recipient text, sender text)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'from',sender,'to',jsonb_build_array(recipient),
    'reply_to','flywithcruza@gmail.com',
    'subject','You’re approved — welcome to Oz League!',
    'text',concat(
      'Hi ',competitor_name,',',E'\n\n',
      'You’re in! Your Oz League registration has been approved.',E'\n\n',
      'Your local drop zone. A nationwide competition. It’s time to put your flying on the scoreboard!',E'\n\n',
      'Ready for your first round?',E'\n',
      '1. Sign in with the same account you used to register.',E'\n',
      '2. Choose an open round and your task: Speed, Time or Distance.',E'\n',
      '3. Upload your original FlySight CSV from a jump made within the round dates.',E'\n',
      '4. Submit your track for review. Once approved, your result joins the round scoreboard.',E'\n\n',
      'Speed and distance are wind-corrected to help you compare flights across locations. Time is your measured result.',E'\n\n',
      'Upload your first track:',E'\n',
      'https://numbers.flywithcruza.com/ozleague/#enter',E'\n\n',
      'Want help taking your next flight further?',E'\n',
      'Remote coaching with Chris Geiler is available for A$20 per track. Select the remote coaching option when submitting your jump for individual feedback on your flight, performance and next training focus.',E'\n',
      'Coaching is optional, arranged separately and does not affect judging.',E'\n\n',
      'Have a question? Reply to this email and I’ll help you get started.',E'\n\n',
      'See you on the scoreboard!',E'\n',
      'Chris Geiler',E'\n','Oz League'
    )
  );
$$;
revoke all on function league_private.approval_welcome_email(text,text,text) from public,anon,authenticated,service_role;

create function league_private.queue_approval_welcome_email() returns trigger
language plpgsql security definer set search_path = '' as $$
declare recipient text; sender text;
begin
  -- Use the confirmed Auth address, never a browser-supplied recipient.
  select email into recipient from auth.users
  where id=new.user_id and email_confirmed_at is not null and deleted_at is null;
  select approval_sender into sender from league_private.registration_email_settings where singleton;
  insert into league_private.registration_notifications(registration_id,kind,payload,failure)
  values(new.user_id,'competitor_approved',
    league_private.approval_welcome_email(new.public_name,recipient,sender),
    case when recipient is null then 'No confirmed recipient email; review Auth account' else null end)
  on conflict(registration_id,kind) do nothing;
  return new;
end;
$$;
revoke all on function league_private.queue_approval_welcome_email() from public,anon,authenticated,service_role;
create trigger league_registration_approved_email
after update of status on public.league_registrations
for each row when (new.status='approved' and old.status is distinct from new.status)
execute function league_private.queue_approval_welcome_email();

-- The original organiser notification must use the now-composite conflict key.
create or replace function league_private.queue_registration_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into league_private.registration_notifications(registration_id,payload)
  values(new.user_id,jsonb_build_object(
    'from','Oz League <onboarding@resend.dev>',
    'to',jsonb_build_array('flywithcruza@gmail.com'),
    'subject','Oz League: new competitor registration',
    'text',concat(
      'A new competitor has requested registration for Oz League.',E'\n\n',
      'Name: ',new.public_name,E'\n','State council: ',new.region,E'\n',
      'Requested: ',to_char(new.requested_at at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI'),
      ' (Sydney time)',E'\n\n','Review and approve the registration:',E'\n',
      'https://numbers.flywithcruza.com/ozleague/#registration',E'\n\n',
      'Registration is still pending. This email does not grant entry access.'
    )
  )) on conflict(registration_id,kind) do nothing;
  return new;
end;
$$;

create or replace function league_private.deliver_registration_notifications() returns void
language plpgsql set search_path = '' as $$
declare item record; api_key text; result integer;
begin
  if not pg_try_advisory_xact_lock(260426,1) then return; end if;
  delete from cron.job_run_details
  where jobid=(select jobid from cron.job where jobname='oz-league-registration-email')
    and end_time<now()-interval '7 days';
  update league_private.registration_notifications
  set failure='Delivery uncertain; inspect Resend before manually retrying'
  where accepted_at is null and failure is null and first_attempt_at<now()-interval '23 hours';
  select decrypted_secret into api_key from vault.decrypted_secrets where name='oz_league_resend_api_key';
  if nullif(trim(api_key),'') is null then return; end if;
  for item in
    select n.* from league_private.registration_notifications n
    where n.accepted_at is null and n.failure is null and n.next_attempt_at<=now()
      and (n.kind='organiser_registration' or
        (select approvals_enabled from league_private.registration_email_settings where singleton))
    order by n.next_attempt_at,n.created_at limit 1 for update skip locked
  loop
    if item.kind='competitor_approved' and not exists(
      select 1 from public.league_registrations where user_id=item.registration_id and status='approved'
    ) then
      update league_private.registration_notifications set failure='Approval withdrawn before delivery' where id=item.id;
      continue;
    end if;
    result:=league_private.send_registration_email(item.payload,api_key,item.id);
    update league_private.registration_notifications
    set attempts=attempts+1,first_attempt_at=coalesce(first_attempt_at,now()),requested_at=now(),
      last_status=result,accepted_at=case when result between 200 and 299 then now() else null end,
      next_attempt_at=now()+make_interval(mins=>least(60,power(2,attempts+1)::int)),
      failure=case
        when result between 200 and 299 then null
        when result between 400 and 499 and result not in (408,425,429)
          then 'Email configuration rejected; inspect Resend and requeue after fixing'
        when attempts+1>=8 then 'Retry limit reached' else null end
    where id=item.id;
  end loop;
end;
$$;
revoke all on function league_private.deliver_registration_notifications() from public,anon,authenticated,service_role;
