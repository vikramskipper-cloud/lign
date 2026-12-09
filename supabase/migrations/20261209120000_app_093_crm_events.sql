alter table public.crm_enquiries add column project_workspace_id uuid references public.workspaces(id);
update public.crm_enquiries e set project_workspace_id=p.workspace_id from public.projects p where p.id=e.project_id;
alter table public.crm_enquiry_files drop constraint crm_enquiry_files_enquiry_id_workspace_id_fkey,
  add foreign key(enquiry_id,workspace_id) references public.crm_enquiries(id,workspace_id) on delete cascade;

create function public.crm_enquiry_project_workspace()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  new.project_workspace_id:=(select p.workspace_id from public.projects p where p.id=new.project_id);
  return new;
end $$;
create trigger crm_enquiry_project_workspace before insert or update of project_id on public.crm_enquiries
  for each row execute function public.crm_enquiry_project_workspace();

create function public.crm_safe_project_activity()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.event_type='crm.enquiry_converted' then new.subject_label:='Converted from enquiry'; end if;
  return new;
end $$;
create trigger crm_safe_project_activity before insert on public.activity_events
  for each row execute function public.crm_safe_project_activity();

create or replace function public.crm_link_project_contact()
returns trigger language plpgsql security definer set search_path='' as $$
declare s public.stakeholders; client uuid; org uuid; contact uuid;
begin
  if new.stakeholder_id is null or new.status<>'active' then return new; end if;
  select p.client_id,w.organization_id into client,org from public.projects p join public.workspaces w on w.id=p.workspace_id where p.id=new.project_id;
  if org is null then return new; end if;
  select * into s from public.stakeholders where id=new.stakeholder_id;
  contact:=public.crm_upsert_contact(org,s.display_name,s.email::text,null);
  if client is not null then perform public.crm_attach_contact(client,contact); end if;
  update public.stakeholders set crm_contact_id=contact where id=s.id and crm_contact_id is distinct from contact;
  return new;
end $$;

-- Only workspace leadership may manage the public connection keys.
create or replace function public.crm_manage_intake(p_workspace uuid,p_channel text,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_token text;
  v_link public.crm_intake_links;
begin
  if not public.lign_is_workspace_admin(p_workspace) or public.crm_can_access(p_workspace) is not true then raise exception 'Workspace leadership required' using errcode='42501'; end if;
  if p_channel is null or p_channel not in ('form','webhook') or p_action is null or p_action not in ('status','rotate','revoke') then
    raise exception 'Invalid intake action' using errcode='22023';
  end if;
  if p_action='revoke' then
    delete from public.crm_intake_links where workspace_id=p_workspace and channel=p_channel;
  elsif p_action='rotate' then
    v_token := encode(extensions.gen_random_bytes(32),'hex');
    insert into public.crm_intake_links(workspace_id,channel,token_hash,public_token)
      values(p_workspace,p_channel,extensions.digest(v_token,'sha256'),case when p_channel='form' then v_token end)
      on conflict(workspace_id,channel) do update set token_hash=excluded.token_hash,
        public_token=excluded.public_token,created_at=now()
      returning * into v_link;
  else
    select * into v_link from public.crm_intake_links where workspace_id=p_workspace and channel=p_channel;
  end if;
  return jsonb_build_object('enabled',v_link.workspace_id is not null,'token',coalesce(v_token,v_link.public_token));
end $$;

create function public.crm_notify_enquiry(p_enquiry uuid,p_event text)
returns void language plpgsql security definer set search_path='' as $$
declare
  e public.crm_enquiries; workspace uuid; source uuid; recipient uuid; recipients uuid[]; actor uuid:=auth.uid();
begin
  select * into e from public.crm_enquiries where id=p_enquiry;
  if not found or public.crm_module_enabled(e.organization_id) is not true then return; end if;
  workspace:=coalesce(e.workspace_id,(select w.id from public.workspaces w where w.organization_id=e.organization_id and w.status='active' order by w.id limit 1));
  if workspace is null then return; end if;
  select m.user_id into recipient from public.workspace_members m where m.id=e.assigned_member_id and m.status='active';
  select array_agg(om.user_id) into recipients
  from public.organization_members om join public.organizations o on o.id=om.organization_id
  where om.organization_id=e.organization_id and om.status='active'
    and (om.role in ('admin','owner') or o.settings->>'crm_access'='all_members')
    and (om.user_id=recipient or (p_event='crm.enquiry_received' and recipient is null and om.role in ('owner','admin')))
    and (p_event<>'crm.enquiry_assigned' or om.user_id is distinct from actor);
  if coalesce(cardinality(recipients),0)=0 then return; end if;
  insert into public.activity_events(workspace_id,actor_profile_id,actor_kind,event_type,subject_kind,subject_id,subject_label)
    values(workspace,actor,case when actor is null then 'system' else 'user' end,p_event,'crm_enquiry',e.id,'Enquiry update') returning id into source;
  insert into public.notifications(workspace_id,recipient_profile_id,source_event_id,event_type,notification_type,category,subject_kind,subject_id,subject_label,payload)
    select workspace,u,source,p_event,p_event,case when p_event='crm.follow_up_due' then 'deadlines' else 'assigned_to_me' end,
      'crm_enquiry',e.id,e.title,jsonb_build_object('object_name',e.title,'deep_link',jsonb_build_object('kind','crm_enquiry','id',e.id,'workspace_id',workspace))
    from unnest(recipients) u;
end $$;
create function public.crm_emit_enquiry_notifications()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' and new.intake_channel='form' then
    perform public.crm_notify_enquiry(new.id,'crm.enquiry_received');
  elsif new.assigned_member_id is not null and (tg_op='INSERT' or old.assigned_member_id is distinct from new.assigned_member_id) then
    perform public.crm_notify_enquiry(new.id,'crm.enquiry_assigned');
  end if;
  return new;
end $$;
create trigger crm_emit_enquiry_notifications after insert or update of assigned_member_id on public.crm_enquiries
  for each row execute function public.crm_emit_enquiry_notifications();

create function public.crm_enqueue_follow_ups()
returns void language plpgsql security definer set search_path='' as $$
declare record_id uuid;
begin
  if not pg_try_advisory_xact_lock(2026120912) then return; end if;
  for record_id in select e.id from public.crm_enquiries e join public.organizations o on o.id=e.organization_id
    join public.workspace_members w on w.id=e.assigned_member_id and w.status='active'
    where e.status not in ('won','lost') and public.crm_module_enabled(o.id)
    and e.follow_up_on=(now() at time zone coalesce(o.settings->'regional'->>'timeZone','UTC'))::date
    and not exists(select 1 from public.notifications n where n.subject_id=e.id and n.recipient_profile_id=w.user_id
      and n.event_type='crm.follow_up_due' and (n.created_at at time zone coalesce(o.settings->'regional'->>'timeZone','UTC'))::date=e.follow_up_on)
  loop
    perform public.crm_notify_enquiry(record_id,'crm.follow_up_due');
  end loop;
end $$;
do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('lign-crm-follow-ups','23 * * * *','select public.crm_enqueue_follow_ups()');
  end if;
end $$;

revoke all on function public.crm_notify_enquiry(uuid,text),public.crm_emit_enquiry_notifications(),public.crm_enqueue_follow_ups(),
  public.crm_enquiry_project_workspace(),public.crm_safe_project_activity() from public,anon,authenticated;
create policy crm_notification_scope on public.notifications as restrictive for select to authenticated
  using(event_type not like 'crm.%' or public.crm_can_access(workspace_id));

create or replace function public.notification_drawer_recipient_access(
  p_recipient uuid, p_notification_type text, p_event_type text, p_project uuid, p_workspace uuid
)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_recipient=auth.uid() and (
    (p_event_type like 'crm.%' and public.crm_can_access(p_workspace))
    or p_notification_type='drawer.invitation'
    or (p_event_type in ('brief.mentioned','brief.request_agreement','brief.agreed','brief.changes_requested',
      'proposal.request_acceptance','proposal.accepted','proposal.changes_requested')
      and public.lign_has_capability(p_project,p_workspace,'project.view'))
  );
$$;
create or replace function public.notification_drawer_items(p_org uuid)
returns table (
  notification public.notifications, kind text, project_name text, object_name text,
  object_key text, version_id uuid, version_number integer, outcome text, excerpt text, action_required boolean
)
language sql stable security definer set search_path = '' as $$
  with personal as materialized (
    select n, p.name as project_name, w.name as workspace_name, e.payload as event_data,
      e.subject_snapshot as event_subject,
      case
        when n.event_type in ('chat.mentioned','design.discussion_mentioned','comment.mentioned','brief.mentioned') then 'mentions'
        when n.event_type in ('review.opened','review.participant_added','design.internal_review_requested','brief.submit','proposal.submit') then 'reviews'
        when n.event_type like 'crm.%' or n.event_type='brief.assigned' then 'assignments'
        when n.event_type in ('approval.sent','approval.requested','brief.request_agreement','proposal.request_acceptance',
          'approval.approved','approval.rejected','approval.responded','design.internal_review_decided',
          'brief.agreed','brief.changes_requested','proposal.accepted','proposal.changes_requested') then 'approvals'
        when n.event_type in ('review.completed','review.reviewer_responded','comment.on_your_work') then 'reviews'
        when n.event_type in ('project.participant.added','project.participant.role_changed') and
          coalesce(e.subject_snapshot->>'to_role',e.subject_snapshot->>'role',e.payload->>'role')='lead' then 'assignments'
        when n.event_type in ('project.participant.added','workspace.member.invited','stakeholder.invited') then 'invitations'
      end as kind
    from public.notifications n
    join public.workspaces w on w.id=n.workspace_id and w.status='active'
    left join public.projects p on p.id=n.project_id
    left join public.activity_events e on e.id=n.source_event_id
    where n.recipient_profile_id=auth.uid() and (p_org is null or w.organization_id=p_org)
      and n.dismissed_at is null
      and (n.event_type not like 'crm.%' or public.crm_can_access(n.workspace_id))
      and (
        public.lign_design_row_visible('notifications',to_jsonb(n))
        or public.notification_drawer_recipient_access(n.recipient_profile_id,n.notification_type,n.event_type,n.project_id,n.workspace_id)
      )
  )
  select x.n, x.kind, coalesce(x.project_name, x.workspace_name),
    coalesce(a.name, nullif((x.n).payload->>'object_name',''),
      case
        when (x.n).event_type like 'brief.%' or (x.n).event_type like 'proposal.%' or x.kind in ('invitations','assignments')
        then coalesce(x.project_name, x.workspace_name)
        else nullif((x.n).subject_label,'')
      end,
      x.project_name, x.workspace_name),
    coalesce(a.id::text, c.target_design_asset_id::text,
      case when (x.n).event_type='brief.assigned' then (x.n).payload->>'item_id'
        when x.kind in ('invitations','assignments') or (x.n).event_type like 'brief.%' or (x.n).event_type like 'proposal.%'
        then coalesce((x.n).project_id,(x.n).workspace_id)::text end,
      (x.n).subject_id::text, (x.n).project_id::text, (x.n).workspace_id::text),
    v.id, v.sequence,
    coalesce(x.event_data->>'review_action', x.event_subject->>'decision', x.event_data->>'decision',
      case when (x.n).event_type='approval.responded' then (x.n).subject_label end),
    case when x.kind='mentions' then left(coalesce(
      m.body, case when c.deleted_at is null then c.body end,
      nullif((x.n).payload->>'excerpt','')
    ), 240) end,
    case
      when (x.n).event_type in ('approval.sent','approval.requested') then
        ar.id is null or (ar.status in ('pending','in_progress') and not exists(
          select 1 from public.approval_responses response
          where response.approval_request_id=ar.id and response.responder_profile_id=auth.uid()))
      when (x.n).event_type in ('review.opened','review.participant_added') then
        r.id is null or (r.status in ('open','in_progress') and exists(
          select 1 from public.review_participants slot
          left join public.workspace_members wm on wm.id=slot.workspace_member_id
          left join public.stakeholders sh on sh.id=slot.stakeholder_id
          where slot.review_id=r.id and slot.removed_at is null
            and coalesce(wm.user_id,sh.user_id)=auth.uid() and slot.status in ('pending','commented')))
      when (x.n).event_type='design.internal_review_requested' then
        v.id is null or exists(select 1 from public.design_version_reviews d where d.version_id=v.id and d.stage='submitted')
      when (x.n).event_type='brief.submit' then exists(
        select 1 from public.project_briefs b where b.project_id=(x.n).project_id and b.status='submitted')
      when (x.n).event_type='brief.request_agreement' then exists(
        select 1 from public.project_briefs b where b.project_id=(x.n).project_id and b.status='awaiting_agreement'
          and b.current_revision_id::text=x.event_data->>'revision_id'
          and not exists(select 1 from public.brief_approver_responses response
            where response.revision_id=b.current_revision_id and response.actor_id=auth.uid()))
      when (x.n).event_type in ('proposal.submit','proposal.request_acceptance') then exists(
        select 1 from public.project_proposals p where p.project_id=(x.n).project_id
          and p.status=case when (x.n).event_type='proposal.submit' then 'submitted' else 'awaiting_acceptance' end
          and ((x.n).event_type='proposal.submit' or p.current_revision_id::text=x.event_data->>'revision_id'))
      when (x.n).event_type='brief.assigned' then exists(
        select 1 from public.project_briefs b cross join lateral jsonb_array_elements(b.document->'items') item
        where b.project_id=(x.n).project_id and item->>'id'=(x.n).payload->>'item_id'
          and item->>'ownerProfileId'=auth.uid()::text)
      when x.kind='assignments' then exists(
        select 1 from public.project_participants pp where pp.id=(x.n).subject_id and pp.status='active' and pp.role='lead')
      else false
    end
  from personal x
  left join public.review_participants rp on (x.n).subject_kind='review_participant' and rp.id=(x.n).subject_id
  left join public.reviews r on r.id=coalesce(rp.review_id,case when (x.n).subject_kind='review' then (x.n).subject_id end)
  left join public.approval_requests ar on ar.id=coalesce(
    case when (x.n).subject_kind='approval_request' then (x.n).subject_id end,
    case when x.event_subject->>'approval_request_id' ~ '^[a-fA-F0-9-]{36}$'
      then (x.event_subject->>'approval_request_id')::uuid end)
  left join public.comments c on (x.n).subject_kind='comment' and c.id=(x.n).subject_id
  left join public.chat_messages m on (x.n).event_type='chat.mentioned'
    and m.id::text=(x.n).payload#>>'{deep_link,id}' and m.workspace_id=(x.n).workspace_id
    and m.project_id is not distinct from (x.n).project_id
  left join public.asset_versions v on v.id=coalesce(r.version_id, ar.version_id, c.target_version_id,
      case when (x.n).subject_kind='asset_version' then (x.n).subject_id end)
    and public.lign_can_read_design_version(v.id)
  left join public.design_assets a on a.id=coalesce(v.design_asset_id,c.target_design_asset_id)
    and public.lign_can_read_design_asset(a.id)
  where x.kind is not null;
$$;

notify pgrst, 'reload schema';

-- The primary contact invariant is checked at commit, so replacing a primary is atomic.
create function public.crm_check_primary_contact()
returns trigger language plpgsql security definer set search_path='' as $$
declare client uuid;
begin
  if tg_table_name='crm_clients' then client:=new.id;
  elsif tg_op='DELETE' then client:=old.client_id;
  else client:=new.client_id;
  end if;
  if exists(select 1 from public.crm_clients c where c.id=client)
     and not exists(select 1 from public.crm_client_contacts l where l.client_id=client and l.is_primary) then
    raise exception 'A client must have one primary contact.' using errcode='23514';
  end if;
  return null;
end $$;
create constraint trigger crm_client_primary_integrity after insert on public.crm_clients
  deferrable initially deferred for each row execute function public.crm_check_primary_contact();
create constraint trigger crm_contact_primary_integrity after insert or update or delete on public.crm_client_contacts
  deferrable initially deferred for each row execute function public.crm_check_primary_contact();
revoke all on function public.crm_check_primary_contact() from public,anon,authenticated;
