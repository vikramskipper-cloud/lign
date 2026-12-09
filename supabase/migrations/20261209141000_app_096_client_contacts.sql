create or replace function public.crm_client_details(p_client uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('contacts',coalesce((
    select jsonb_agg(to_jsonb(t)||jsonb_build_object('is_primary',l.is_primary,'needs_review',l.needs_review,'invite_status',public.crm_contact_invite_status(t.id),'projects',coalesce((
      select jsonb_agg(to_jsonb(access)) from (
      select p.id,p.name,pp.role
      from public.stakeholders s join public.project_participants pp on pp.stakeholder_id=s.id and pp.status='active'
      join public.projects p on p.id=pp.project_id where s.crm_contact_id=t.id and p.client_id=c.id
      and s.status in ('active','invited')
      union
      select p.id,p.name,'delivery' from public.final_delivery_guest_recipients g
      join public.stakeholders s on s.id=g.stakeholder_id join public.releases r on r.id=g.release_id
      join public.projects p on p.id=r.project_id where s.crm_contact_id=t.id and p.client_id=c.id
      ) access
    ),'[]'::jsonb)) order by l.is_primary desc,t.name)
    from public.crm_client_contacts l join public.crm_contacts t on t.id=l.contact_id where l.client_id=c.id
  ),'[]'::jsonb),'projects',coalesce((select jsonb_agg(p) from public.crm_related_projects(c.id) p),'[]'::jsonb),
  'enquiries',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.title,'status',e.status))
      from public.crm_enquiries e where e.client_id=c.id),'[]'::jsonb))
  from public.crm_clients c where c.id=p_client and public.crm_org_access(c.organization_id)
$$;

create or replace function public.crm_change_contact(p_client uuid,p_contact uuid,p_data jsonb,p_action text)
returns uuid language plpgsql security definer set search_path='' as $$
declare org uuid; contact uuid:=p_contact; primary_contact boolean; duplicate jsonb; email_value text:=nullif(lower(btrim(p_data->>'email')),'');
begin
  select c.organization_id into org from public.crm_clients c where c.id=p_client for update;
  if public.crm_org_access(org) is not true then raise exception 'CRM access required' using errcode='42501'; end if;
  if p_contact is not null then
    select l.is_primary into primary_contact from public.crm_client_contacts l where l.client_id=p_client and l.contact_id=p_contact;
    if not found then raise exception 'Contact unavailable' using errcode='42501'; end if;
  end if;
  if p_action='remove' and p_contact is not null then
    perform public.crm_detach_contact_access(p_client,p_contact);
    delete from public.crm_client_contacts where client_id=p_client and contact_id=p_contact;
    if not exists(select 1 from public.crm_client_contacts where contact_id=p_contact) then
      update public.stakeholders set crm_contact_id=null where crm_contact_id=p_contact;
      delete from public.crm_contacts where id=p_contact;
    end if;
    if primary_contact then update public.crm_client_contacts set is_primary=true where client_id=p_client and contact_id=(
      select contact_id from public.crm_client_contacts where client_id=p_client order by contact_id limit 1); end if;
  elsif p_action='save' and coalesce(length(btrim(p_data->>'name')),0)>0 then
    if email_value is not null and (length(email_value)>254 or email_value !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') then
      raise exception 'Enter a valid email address.' using errcode='22023';
    end if;
    if email_value is not null then
      perform pg_advisory_xact_lock(hashtextextended('crm:contact:'||org||':'||email_value,0));
      duplicate:=public.crm_client_duplicate(org,null,email_value,null);
      if duplicate->>'contactId' is not null and (duplicate->>'contactId')::uuid is distinct from contact then
        raise exception 'This email belongs to % at %',duplicate->>'contactName',coalesce(duplicate->>'clientName','this studio')
          using errcode='PT409',detail=duplicate::text;
      end if;
    end if;
    if contact is null then
      begin
        insert into public.crm_contacts(organization_id,name,email,phone)
        values(org,btrim(p_data->>'name'),email_value,nullif(btrim(p_data->>'phone'),''))
        returning id into contact;
      exception when unique_violation then
        duplicate:=public.crm_client_duplicate(org,null,email_value,null);
        raise exception 'This email belongs to % at %',duplicate->>'contactName',coalesce(duplicate->>'clientName','this studio')
          using errcode='PT409',detail=duplicate::text;
      end;
      perform public.crm_attach_contact(p_client,contact);
    else
      if email_value is null and exists(select 1 from public.stakeholders where crm_contact_id=contact) then
        raise exception 'An email is required for a contact linked to project access.' using errcode='22023'; end if;
      if exists(select 1 from public.stakeholders s join auth.users u on lower(u.email)=email_value
        where s.crm_contact_id=contact and s.user_id is not null and s.user_id<>u.id) then
        raise exception 'This email belongs to another account.' using errcode='22023'; end if;
      if exists(select 1 from public.stakeholders s where s.crm_contact_id=contact and s.user_id is not null
        and s.email::text is distinct from email_value and (
          exists(select 1 from public.project_participants where stakeholder_id=s.id and status='active')
          or exists(select 1 from public.final_delivery_guest_recipients where stakeholder_id=s.id)
        )) then
        raise exception 'Remove the existing project access before changing this signed-in contact’s email.' using errcode='22023';
      end if;
      -- Pending links still address the former email and cannot be reused.
      update public.invitations i set status='revoked' from public.stakeholders s
        where s.crm_contact_id=contact and i.workspace_id=s.workspace_id and i.email=s.email
        and i.kind='stakeholder' and i.status='sent' and lower(i.email::text) is distinct from email_value;
      update public.crm_contacts set name=btrim(p_data->>'name'),email=email_value,phone=nullif(btrim(p_data->>'phone'),'') where id=contact;
      update public.stakeholders set crm_contact_id=null
        where crm_contact_id=contact and user_id is not null and email::text is distinct from email_value;
      update public.stakeholders set email=email_value::extensions.citext where crm_contact_id=contact and user_id is null
        and email::text is distinct from email_value;
      update public.crm_client_contacts set needs_review=false where client_id=p_client and contact_id=contact;
    end if;
    update public.crm_contacts set title=nullif(btrim(p_data->>'title'),'') where id=contact;
    if p_data->>'is_primary'='true' then
      update public.crm_client_contacts set is_primary=false where client_id=p_client and is_primary and contact_id<>contact;
      update public.crm_client_contacts set is_primary=true where client_id=p_client and contact_id=contact;
    end if;
  else raise exception 'Choose a contact and valid action.' using errcode='22023'; end if;
  return contact;
exception when unique_violation then
  duplicate:=public.crm_client_duplicate(org,null,email_value,null);
  if duplicate->>'contactId' is null or (duplicate->>'contactId')::uuid is not distinct from contact then raise; end if;
  raise exception 'This email belongs to % at %',duplicate->>'contactName',coalesce(duplicate->>'clientName','this studio')
    using errcode='PT409',detail=duplicate::text;
end $$;


create function public.crm_detach_contact_access(p_client uuid,p_contact uuid)
returns void language plpgsql security definer set search_path='' as $$
declare entry record;
begin
  if (select count(*) from public.crm_client_contacts where client_id=p_client)<=1
    and exists(select 1 from public.projects where client_id=p_client and status not in ('closed','archived')) then
    raise exception 'Add another contact before removing the primary contact from a client with open projects.' using errcode='22023';
  end if;
  for entry in select pp.id from public.project_participants pp
    join public.stakeholders s on s.id=pp.stakeholder_id join public.projects p on p.id=pp.project_id
    where s.crm_contact_id=p_contact and p.client_id=p_client and pp.status='active'
  loop
    perform public.remove_project_participant(entry.id);
  end loop;
  for entry in select g.release_id,g.stakeholder_id
    from public.final_delivery_guest_recipients g join public.releases r on r.id=g.release_id
    join public.projects p on p.id=r.project_id join public.stakeholders s on s.id=g.stakeholder_id
    where s.crm_contact_id=p_contact and p.client_id=p_client
  loop
    perform public.revoke_final_delivery_recipient(entry.release_id,entry.stakeholder_id);
  end loop;
  update public.invitations i set status='revoked' from public.stakeholders s
    where s.crm_contact_id=p_contact and i.workspace_id=s.workspace_id and i.email=s.email
    and i.kind='stakeholder' and i.status='sent'
    and not exists(select 1 from public.project_participants where stakeholder_id=s.id and status='active')
    and not exists(select 1 from public.final_delivery_guest_recipients where stakeholder_id=s.id);
end $$;

create or replace function public.crm_check_primary_contact()
returns trigger language plpgsql security definer set search_path='' as $$
declare client uuid;
begin
  if tg_table_name='crm_clients' then client:=new.id;
  elsif tg_op='DELETE' then client:=old.client_id;
  else client:=new.client_id;
  end if;
  if exists(select 1 from public.crm_client_contacts where client_id=client)
     and not exists(select 1 from public.crm_client_contacts where client_id=client and is_primary) then
    raise exception 'Choose one primary contact.' using errcode='23514';
  end if;
  return null;
end $$;

create function public.crm_move_client_contact(p_client uuid,p_contact uuid,p_source uuid)
returns void language plpgsql security definer set search_path='' as $$
declare org uuid;
begin
  perform 1 from public.crm_clients where id in (p_client,p_source) order by id for update;
  select organization_id into org from public.crm_clients where id=p_client;
  if public.crm_org_access(org) is not true or public.lign_is_org_admin(org) is not true or p_source=p_client
    or not exists(select 1 from public.crm_contacts where id=p_contact and organization_id=org)
    or (p_source is not null and not exists(select 1 from public.crm_clients where id=p_source and organization_id=org))
    then raise exception 'Studio leadership required' using errcode='42501'; end if;
  if p_source is null and exists(select 1 from public.crm_client_contacts where contact_id=p_contact and client_id<>p_client) then
    raise exception 'The contact changed. Check the email again.' using errcode='PT409';
  end if;
  perform public.crm_attach_contact(p_client,p_contact);
  if p_source is not null then
    perform public.crm_change_contact(p_source,p_contact,'{}','remove');
  end if;
end $$;

create function public.crm_grant_client_project_access(p_client uuid,p_project uuid,p_contact uuid,p_name text,p_email text,p_role text,p_include_completed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare org uuid; project public.projects; person public.crm_contacts; participant public.project_participants; invite record;
  email_value text:=nullif(lower(btrim(p_email)),''); name_value text:=nullif(btrim(p_name),'');
begin
  select organization_id into org from public.crm_clients where id=p_client for update;
  select p.* into project from public.projects p join public.workspaces w on w.id=p.workspace_id
    where p.id=p_project and p.client_id=p_client and w.organization_id=org and w.status='active' for share of p;
  if project.id is null or public.crm_org_access(org) is not true or not (
    public.lign_is_workspace_admin(project.workspace_id)
    or public.lign_has_capability(p_project,project.workspace_id,'project.manage_access')) then
    raise exception 'You need project management access to invite this contact.' using errcode='42501';
  end if;
  if project.status='archived' or (project.status='closed' and p_include_completed is distinct from true)
    or p_role is null or p_role not in ('approver','reviewer') then
    raise exception 'Choose an available project and role.' using errcode='22023';
  end if;
  if p_contact is not null then
    select t.* into person from public.crm_contacts t join public.crm_client_contacts l on l.contact_id=t.id
      where l.client_id=p_client and t.id=p_contact and t.organization_id=org;
    if not found then raise exception 'Choose a contact for this client.' using errcode='22023'; end if;
    email_value:=person.email; name_value:=person.name;
  end if;
  if email_value is null or length(email_value)>254 or email_value !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or length(name_value)>254 then raise exception 'Enter a valid contact email and name.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('lign:stakeholder:'||project.workspace_id||':'||email_value,39));
  if p_contact is null then
    select t.* into person from public.crm_contacts t where t.organization_id=org and t.email=email_value;
    if not found then
      p_contact:=public.crm_upsert_contact(org,coalesce(name_value,email_value),email_value,null);
      select t.* into person from public.crm_contacts t where t.id=p_contact;
    elsif exists(select 1 from public.crm_client_contacts where contact_id=person.id and client_id<>p_client)
      and not exists(select 1 from public.crm_client_contacts where contact_id=person.id and client_id=p_client) then
      raise exception 'This email belongs to % at %. Add or move the contact from the client page first.',
        person.name,coalesce((public.crm_client_duplicate(org,null,email_value,null))->>'clientName','this studio')
        using errcode='22023';
    end if;
    perform public.crm_attach_contact(p_client,person.id);
    name_value:=person.name;
  end if;
  select pp.* into participant from public.project_participants pp join public.stakeholders s on s.id=pp.stakeholder_id
    where pp.project_id=p_project and s.email=email_value and pp.status='active' for update of pp;
  if participant.id is not null and participant.role<>p_role then
    perform public.change_project_participant_role(participant.id,p_role);
  end if;
  select * into invite from public.invite_external_project_identity(project.workspace_id,email_value,p_project,p_role,name_value,14);
  if invite.out_token is not null then perform public.queue_invitation_email(invite.out_token,null); end if;
  return jsonb_build_object('invited',invite.out_token is not null,'roleChanged',participant.id is not null and participant.role<>p_role);
end $$;

revoke all on function public.crm_detach_contact_access(uuid,uuid),public.crm_move_client_contact(uuid,uuid,uuid),
  public.crm_grant_client_project_access(uuid,uuid,uuid,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.crm_move_client_contact(uuid,uuid,uuid),
  public.crm_grant_client_project_access(uuid,uuid,uuid,text,text,text,boolean) to authenticated;
