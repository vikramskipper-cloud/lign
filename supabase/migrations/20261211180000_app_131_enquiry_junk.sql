-- Junk is separate from the stage so restoration preserves the enquiry's placement and history.
alter table public.crm_enquiries
  add column junked_at timestamptz,
  add column junked_by uuid references public.profiles(id) on delete set null,
  add column junk_reason text,
  add constraint crm_enquiry_junk_fields check (
    (junked_at is null and junked_by is null and junk_reason is null)
    or (junked_at is not null and junk_reason is not null and length(btrim(junk_reason)) between 1 and 500
      and project_id is null and converted_at is null and status<>'won'
      and follow_up_on is null and next_follow_up_action is null and follow_up_set_by_touchpoint_id is null)
  );

create index crm_enquiry_junk_org on public.crm_enquiries(organization_id,workspace_id,updated_at desc)
  where junked_at is not null;

-- Reused write RPCs still reach this guard if a stale tab submits to a junked enquiry.
-- Client merges and foreign-key cleanup can maintain references without opening the enquiry.
create function public.crm_guard_junked_enquiry()
returns trigger language plpgsql set search_path='' as $$
begin
  if (new.client_id,new.contact_id) is distinct from (old.client_id,old.contact_id)
    and (to_jsonb(new)-array['client_id','contact_id','updated_at']) is not distinct from
        (to_jsonb(old)-array['client_id','contact_id','updated_at']) then
    return new;
  end if;
  if pg_trigger_depth()>1 and (to_jsonb(new)-array['created_by','assigned_user_id','assigned_member_id','junked_by']) is not distinct from
      (to_jsonb(old)-array['created_by','assigned_user_id','assigned_member_id','junked_by']) then
    return new;
  end if;
  raise exception 'Restore this enquiry from Junk before making changes.' using errcode='22023';
end $$;

create trigger aaa_crm_guard_junked_enquiry before update on public.crm_enquiries
  for each row when (old.junked_at is not null and new.junked_at is not null)
  execute function public.crm_guard_junked_enquiry();

create function public.crm_guard_junked_quote()
returns trigger language plpgsql security definer set search_path='' as $$
declare junk_time timestamptz;
begin
  select junked_at into junk_time from public.crm_enquiries where id=new.enquiry_id for update;
  if junk_time is not null then
    raise exception 'Restore this enquiry from Junk before sending a quote.' using errcode='22023';
  end if;
  return new;
end $$;

create trigger crm_guard_junked_quote before insert on public.crm_discovery_quotes
  for each row execute function public.crm_guard_junked_quote();

revoke all on function public.crm_guard_junked_enquiry(),public.crm_guard_junked_quote() from public,anon,authenticated;


create or replace function public.crm_record_manual_follow_up()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  recorded_at timestamptz:=clock_timestamp();
  junked boolean:=new.junked_at is not null and old.junked_at is null;
  closed boolean:=junked or (new.status in ('won','lost') and old.status not in ('won','lost'));
  reopened boolean:=old.status in ('won','lost') and new.status not in ('won','lost');
begin
  if current_setting('lign.crm_follow_up_replay',true)=new.id::text then return new; end if;
  if not (closed or reopened)
    and (new.follow_up_on,new.next_follow_up_action) is not distinct from (old.follow_up_on,old.next_follow_up_action) then return new; end if;

  update public.crm_history set follow_up_state=case when closed then 'cleared' else 'superseded' end,
    superseded_at=recorded_at,superseded_by_touchpoint_id=null,completed_at=null
    where id=old.follow_up_set_by_touchpoint_id;
  new.follow_up_set_by_touchpoint_id:=null;
  insert into public.crm_history(organization_id,enquiry_id,event,detail,created_at)
    values(new.organization_id,new.id,case when closed then 'follow_up_cleared' else 'follow_up_changed' end,jsonb_build_object(
      'previousDate',old.follow_up_on,'previousAction',old.next_follow_up_action,
      'kind',case when closed then 'closed' when reopened then 'reopened' else 'manual' end,
      'closedStage',case when junked then 'junk' when closed then new.status end,
      'nextDate',new.follow_up_on,'nextAction',new.next_follow_up_action
    ),recorded_at);
  return new;
end $$;

create or replace function public.crm_list_filtered(p_org uuid,p_workspace uuid,p_tab text,p_search text,p_status text,p_assignee text,p_due date,p_page integer,p_sources text[])
returns jsonb language sql stable set search_path='' as $$
  with studio as (
    select coalesce(settings#>>'{regional,timeZone}','') in ('','UTC','Asia/Kolkata','Asia/Calcutta')
      and coalesce(settings#>>'{regional,currency}','') in ('','INR') as allow_legacy_indian
    from public.organizations where id=p_org
  ), people as materialized (
    select (person->>'id')::uuid as id,person->>'name' as name
    from jsonb_array_elements(public.crm_enquiry_assignees(p_org)) person where p_tab='enquiries'
  ), search as (
    select lower(trim(coalesce(p_search,''))) as raw,
      trim(regexp_replace(lower(coalesce(p_search,'')),'[^[:alnum:]]+',' ','g')) as words,
      regexp_replace(coalesce(p_search,''),'[^0-9]','','g') as digits,
      lower(trim(coalesce(p_search,''))) ~ '^\+?[0-9 ().-]+$' as is_phone
  ), records as materialized (
    select to_jsonb(e)||jsonb_build_object('assignee_name',person.name,
      'assignee_user_id',coalesce(e.assigned_user_id,m.user_id)) as row,e.updated_at as sort_date,e.id
    from public.crm_enquiries e left join lateral (
      select m.user_id from public.workspace_members m where m.id=e.assigned_member_id and m.status='active' limit 1
    ) m on true
    left join people person on person.id=coalesce(e.assigned_user_id,m.user_id)
    left join public.crm_client_contacts primary_contact
      on primary_contact.client_id=e.client_id and primary_contact.is_primary and e.contact_id is null and e.email is null
    left join public.crm_contacts contact on contact.id=coalesce(e.contact_id,primary_contact.contact_id)
      and contact.organization_id=e.organization_id
    left join public.crm_clients client on client.id=e.client_id and client.organization_id=e.organization_id
    cross join search
    cross join lateral (select lower(concat_ws(' ',e.title,e.name,e.company,e.email,e.phone,e.requirements,
      e.intake_location,e.source,client.name,contact.name,contact.email,contact.phone)) as searchable) match_text
    where p_tab='enquiries' and e.organization_id=p_org and (p_workspace is null or e.workspace_id=p_workspace)
      and (case when p_status='junk' then e.junked_at is not null
        else e.junked_at is null and (p_status='' or e.status=p_status) end) and (p_assignee='' or (p_assignee='unassigned' and coalesce(e.assigned_user_id,m.user_id) is null)
      or (p_assignee in ('mine','me') and coalesce(e.assigned_user_id,m.user_id)=auth.uid()) or coalesce(e.assigned_user_id,m.user_id)::text=p_assignee or e.assigned_member_id::text=p_assignee)
      and (coalesce(cardinality(p_sources),0)=0 or
        (case when e.source='form' then 'website'
              when e.source in ('call','email','whatsapp','referral','walk_in','website') then e.source
              else 'other' end)=any(p_sources))
      and (p_due is null or (e.follow_up_on<=p_due and e.status not in ('won','lost')))
      and (
        ((not search.is_phone or not starts_with(search.raw,'+'))
          and (strpos(match_text.searchable,search.raw)>0
            or (search.words<>'' and strpos(regexp_replace(match_text.searchable,'[^[:alnum:]]+',' ','g'),search.words)>0)))
        or (search.is_phone and (
          public.crm_enquiry_phone_matches(e.phone,search.digits,starts_with(search.raw,'+'),coalesce((select allow_legacy_indian from studio),false))
          or public.crm_enquiry_phone_matches(contact.phone,search.digits,starts_with(search.raw,'+'),coalesce((select allow_legacy_indian from studio),false))))
      )
    union all
    select to_jsonb(c)||jsonb_build_object('email',t.email,'phone',t.phone,'contact_name',t.name),c.updated_at,c.id
    from public.crm_clients c left join public.crm_client_contacts l on l.client_id=c.id and l.is_primary
    left join public.crm_contacts t on t.id=l.contact_id
    where p_tab='clients' and c.organization_id=p_org and (strpos(lower(c.name),lower(btrim(p_search)))>0 or exists(
      select 1 from public.crm_client_contacts x join public.crm_contacts m on m.id=x.contact_id where x.client_id=c.id
      and strpos(lower(concat_ws(' ',m.name,m.email,m.phone)),lower(btrim(p_search)))>0))
  ), page as (select * from records order by sort_date desc,id limit 25 offset 25 * greatest(0,least(p_page,10000)))
  select jsonb_build_object('total',(select count(*) from records),'rows',coalesce((select jsonb_agg(row order by sort_date desc,id) from page),'[]'))
    || case when p_tab='enquiries' and p_status is distinct from 'junk' then jsonb_build_object('values',coalesce((
      select jsonb_agg(v order by v.currency) from (
        select row->>'currency' as currency,sum((row->>'estimated_value')::numeric) as amount
        from records where row->>'estimated_value' is not null group by row->>'currency'
      ) v
    ),'[]')) else '{}'::jsonb end
$$;

create or replace function public.crm_manage_record(p_org uuid,p_kind text,p_id uuid,p_action text,p_target uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare c public.crm_clients; e public.crm_enquiries;
begin
  if public.crm_org_access(p_org) is not true then raise exception 'CRM access required' using errcode='42501'; end if;
  if p_kind='enquiry' and p_action='delete' then
    select * into e from public.crm_enquiries where id=p_id and organization_id=p_org for update;
    if not found or not public.lign_is_org_admin(p_org) then
      raise exception 'Only studio owners and admins can delete junk enquiries.' using errcode='42501';
    end if;
    if e.junked_at is null then
      raise exception 'Mark the enquiry as junk before deleting it.' using errcode='22023';
    end if;
    insert into public.crm_history(organization_id,actor_id,event,detail)
      values(p_org,auth.uid(),'enquiry_permanently_deleted',jsonb_build_object('enquiryId',e.id));
    delete from public.crm_enquiries where id=p_id;
  elsif p_kind='client' and public.lign_is_org_admin(p_org) then
    perform 1 from public.crm_clients where organization_id=p_org and id in (p_id,p_target) order by id for update;
    select * into c from public.crm_clients where id=p_id and organization_id=p_org;
    if not found then raise exception 'Client unavailable' using errcode='42501'; end if;
    if p_action='merge' then
      if p_target=p_id or not exists(select 1 from public.crm_clients where id=p_target and organization_id=p_org) then
        raise exception 'Choose another client from this studio.' using errcode='22023'; end if;
      insert into public.crm_client_contacts(client_id,contact_id,is_primary,needs_review)
        select p_target,source.contact_id,source.is_primary and not exists(
          select 1 from public.crm_client_contacts target where target.client_id=p_target),false
        from public.crm_client_contacts source where source.client_id=p_id on conflict do nothing;
      update public.crm_client_notes source set client_id=p_target,
        is_pinned=source.is_pinned and not exists(select 1 from public.crm_client_notes target where target.client_id=p_target and target.is_pinned)
        where source.client_id=p_id;
      update public.crm_client_events set client_id=p_target where client_id=p_id;
      update public.crm_client_reminders set client_id=p_target where client_id=p_id;
      update public.crm_project_clients set client_id=p_target where client_id=p_id;
      update public.projects set client_id=p_target where client_id=p_id;
      update public.crm_enquiries set client_id=p_target,updated_at=clock_timestamp() where client_id=p_id;
      insert into public.crm_history(organization_id,actor_id,event,detail)
        values(p_org,auth.uid(),'clients_merged',jsonb_build_object('from',p_id,'fromName',c.name,'to',p_target));
    elsif p_action='delete' then
      if exists(select 1 from public.projects where client_id=p_id) then
        raise exception 'Unlink or reassign this client’s projects first.' using errcode='22023'; end if;
      update public.crm_enquiries set client_id=null,updated_at=clock_timestamp() where client_id=p_id;
    else raise exception 'Choose a client action.' using errcode='22023'; end if;
    delete from public.crm_clients where id=p_id;
  else raise exception 'Studio leadership required' using errcode='42501'; end if;
end $$;

create function public.crm_manage_enquiry_junk(p_enquiry uuid,p_expected timestamptz,p_action text,
  p_reason text default null,p_follow_up date default null,p_next_action text default null)
returns void language plpgsql security definer set search_path='' as $$
declare
  e public.crm_enquiries;
  actor uuid:=auth.uid();
  actor_is_admin boolean;
  reason_value text:=nullif(btrim(p_reason),'');
  action_value text:=nullif(btrim(p_next_action),'');
begin
  select * into e from public.crm_enquiries where id=p_enquiry for update;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  actor_is_admin:=public.lign_is_org_admin(e.organization_id);
  if (p_action='mark' and not actor_is_admin and actor is distinct from e.created_by)
    or (p_action='restore' and not actor_is_admin) then
    raise exception 'Enquiry management access required.' using errcode='42501';
  end if;
  if e.updated_at is distinct from p_expected then
    raise exception 'This enquiry changed. Reload and try again.' using errcode='PT409';
  end if;

  if p_action='mark' then
    if e.junked_at is not null then return; end if;
    if reason_value is null or length(reason_value)>500 then
      raise exception 'Enter a reason of up to 500 characters.' using errcode='22023';
    end if;
    if e.project_id is not null or e.converted_at is not null or e.status='won' then
      raise exception 'Enquiries that are won or linked to a project cannot be marked as junk.' using errcode='22023';
    end if;
    if exists(select 1 from public.crm_discovery_quotes q where q.enquiry_id=e.id
      and (q.status='accepted' or (q.status in ('queued','pending') and q.expires_at>clock_timestamp()))) then
      raise exception 'An active or accepted discovery quote is linked to this enquiry.' using errcode='22023';
    end if;
    update public.crm_enquiries set
      junked_at=clock_timestamp(),junked_by=actor,junk_reason=reason_value,
      follow_up_on=null,next_follow_up_action=null,follow_up_set_by_touchpoint_id=null,updated_at=clock_timestamp()
      where id=e.id;
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(e.organization_id,e.id,actor,'enquiry_junked',jsonb_build_object('reason',reason_value));
  elsif p_action='restore' then
    if e.junked_at is null then return; end if;
    if p_follow_up is not null and (e.status in ('won','lost') or p_follow_up<public.crm_studio_today(e.organization_id)
      or length(action_value)>160) then
      raise exception 'Choose a valid follow-up date for an open enquiry.' using errcode='22023';
    end if;
    update public.crm_enquiries set
      junked_at=null,junked_by=null,junk_reason=null,updated_at=clock_timestamp(),
      follow_up_on=p_follow_up,next_follow_up_action=case when p_follow_up is not null then action_value end
      where id=e.id;
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(e.organization_id,e.id,actor,'enquiry_restored',jsonb_build_object('to',e.status));
  else
    raise exception 'Choose a valid Junk action.' using errcode='22023';
  end if;
end $$;

revoke all on function public.crm_manage_enquiry_junk(uuid,timestamptz,text,text,date,text) from public,anon,authenticated;
grant execute on function public.crm_manage_enquiry_junk(uuid,timestamptz,text,text,date,text) to authenticated;


notify pgrst, 'reload schema';
