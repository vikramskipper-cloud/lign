-- The manual creation flow schedules a new follow-up. Existing overdue dates
-- stay available as history, including when an enquiry is edited.
create function public.crm_validate_new_enquiry_follow_up()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  studio_timezone text;
begin
  select zone.name into studio_timezone
  from public.organizations o
  join pg_catalog.pg_timezone_names zone on zone.name = o.settings->'regional'->>'timeZone'
  where o.id = new.organization_id;

  if new.follow_up_on < (clock_timestamp() at time zone coalesce(studio_timezone, 'UTC'))::date then
    raise exception 'Choose today or a future date for the follow-up.' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function public.crm_validate_new_enquiry_follow_up() from public, anon, authenticated;
create trigger crm_validate_new_enquiry_follow_up
  before insert on public.crm_enquiries
  for each row when (new.creation_request_id is not null and new.follow_up_on is not null)
  execute function public.crm_validate_new_enquiry_follow_up();
