alter table public.crm_enquiries
  add column last_contact_outcome text,
  add column next_follow_up_action text;

create function public.crm_log_contact(p_enquiry uuid,p_expected timestamptz,p_outcome text,p_note text,
  p_portfolio_url text,p_follow_up text,p_next_date date,p_next_action text)
returns void language plpgsql security definer set search_path='' as $$
declare
  e public.crm_enquiries;
  recorded_at timestamptz:=clock_timestamp();
  note_value text:=nullif(btrim(p_note),'');
  link_value text:=nullif(btrim(p_portfolio_url),'');
  action_value text:=nullif(btrim(p_next_action),'');
  due date;
  studio_timezone text;
begin
  select * into e from public.crm_enquiries where id=p_enquiry for update;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  if e.updated_at is distinct from p_expected then
    raise exception 'This enquiry changed. Reload and try again.' using errcode='PT409';
  end if;
  if e.status in ('won','lost') then raise exception 'Reopen this enquiry to log contact.' using errcode='22023'; end if;
  if p_outcome is null or p_outcome not in ('no_answer','spoke','callback_requested','portfolio_requested','portfolio_shared','details_received') then
    raise exception 'Choose a contact outcome.' using errcode='22023';
  end if;
  if length(note_value)>1000 then raise exception 'Keep the note to 1,000 characters.' using errcode='22023'; end if;
  if link_value is not null and (p_outcome<>'portfolio_shared' or length(link_value)>2000
      or link_value !~* '^https?://[^[:space:]/?#]+[^[:space:]]*$') then
    raise exception 'Enter a portfolio link starting with https:// or http://.' using errcode='22023';
  end if;

  case p_follow_up
    when 'keep' then
      if e.follow_up_on is null then raise exception 'There is no follow-up to keep.' using errcode='22023'; end if;
      due:=e.follow_up_on;
      action_value:=e.next_follow_up_action;
    when 'schedule' then
      select zone.name into studio_timezone
      from public.organizations o join pg_catalog.pg_timezone_names zone on zone.name=o.settings->'regional'->>'timeZone'
      where o.id=e.organization_id;
      if p_next_date is null or p_next_date<(recorded_at at time zone coalesce(studio_timezone,'UTC'))::date
          or coalesce(length(action_value),0) not between 1 and 160 then
        raise exception 'Enter a next action and choose today or a future follow-up date.' using errcode='22023';
      end if;
      due:=p_next_date;
    when 'none' then
      action_value:=null;
    else raise exception 'Choose what to do about the next follow-up.' using errcode='22023';
  end case;

  update public.crm_enquiries set last_follow_up_at=recorded_at,last_contact_outcome=p_outcome,
    follow_up_on=due,next_follow_up_action=action_value,updated_at=recorded_at,
    status=case when e.status='new' and p_outcome in ('spoke','callback_requested','portfolio_requested','details_received')
      then 'contacted' else e.status end
    where id=e.id;
  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail,created_at)
    values(e.organization_id,e.id,auth.uid(),'contact_logged',jsonb_strip_nulls(jsonb_build_object(
      'outcome',p_outcome,'note',note_value,'portfolioUrl',link_value,'followUp',p_follow_up,'nextDate',due,'nextAction',action_value
    )),recorded_at);
end $$;

create function public.crm_clear_unscheduled_action()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.follow_up_on is null or new.status in ('won','lost') then new.next_follow_up_action:=null; end if;
  return new;
end $$;

create trigger crm_clear_unscheduled_action before update of status,follow_up_on on public.crm_enquiries
  for each row execute function public.crm_clear_unscheduled_action();
revoke all on function public.crm_log_contact(uuid,timestamptz,text,text,text,text,date,text),
  public.crm_clear_unscheduled_action() from public,anon,authenticated;
grant execute on function public.crm_log_contact(uuid,timestamptz,text,text,text,text,date,text) to authenticated;

notify pgrst, 'reload schema';
