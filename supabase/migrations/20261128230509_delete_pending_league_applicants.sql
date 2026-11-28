-- Only the organiser can remove an unapproved application. Keep the Auth
-- account and all submitted tracks; deletion allows a fresh registration.
create function public.league_delete_applicant(applicant_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare saved public.league_registrations;
begin
  if auth.uid() is null or not coalesce(public.current_user_is_app_owner(),false)
  then raise exception 'Owner access required'; end if;
  select * into saved from public.league_registrations
  where user_id=applicant_id for update;
  if not found or saved.status not in ('pending','rejected') then
    raise exception 'Only pending or declined applicants can be deleted. Refresh registrations';
  end if;
  if exists(select 1 from public.league_entries where user_id=applicant_id) then
    raise exception 'This applicant has submitted tracks and cannot be deleted';
  end if;
  delete from public.league_registrations where user_id=applicant_id;
end;
$$;
revoke all on function public.league_delete_applicant(uuid) from public,anon,authenticated;
grant execute on function public.league_delete_applicant(uuid) to authenticated;
