create function public.crm_client_pending_items(p_client uuid)
returns table(kind text,item_id uuid,project_id uuid,workspace_id uuid,project_name text,contact_id uuid,contact_name text,
  email text,item_name text,version integer,requested_at timestamptz,path text)
language sql stable security definer set search_path='' as $$
  with projects as (
    select p.id,p.workspace_id,p.name,'/workspace/'||p.workspace_id||'/project/'||p.id as root
      from public.projects p join public.workspaces w on w.id=p.workspace_id and w.status='active'
      where p.client_id=p_client and p.status<>'archived'
  ), contacts as (
    select p.*,pp.id as participant,pp.role,s.id as stakeholder,s.user_id,c.id as contact_id,
      c.name as contact_name,c.email::text as email
    from projects p join public.project_participants pp on pp.project_id=p.id and pp.status='active'
    join public.stakeholders s on s.id=pp.stakeholder_id and s.status in ('invited','active')
    join public.crm_client_contacts l on l.client_id=p_client and l.contact_id=s.crm_contact_id
    join public.crm_contacts c on c.id=l.contact_id
  )
  select 'brief',v.id,c.id,c.workspace_id,c.name,c.contact_id,c.contact_name,c.email,
    'Project brief',v.number,v.created_at,c.root||'/brief'
  from contacts c join public.project_briefs b on b.project_id=c.id and b.status='awaiting_agreement'
  join public.project_brief_revisions v on v.id=b.current_revision_id
  where c.role='approver' and (
    exists(select 1 from public.brief_revision_approvers a where a.revision_id=v.id and a.participant_id=c.participant and a.user_id=c.user_id
      and not exists(select 1 from public.brief_approver_responses r where r.revision_id=a.revision_id and r.participant_id=a.participant_id))
    or (v.respondent_participant_id=c.participant and not exists(select 1 from public.brief_revision_approvers a where a.revision_id=v.id))
  )
  union all
  select 'proposal',v.id,c.id,c.workspace_id,c.name,c.contact_id,c.contact_name,c.email,
    'Design proposal',v.number,v.created_at,c.root||'/proposal'
  from contacts c join public.project_proposals p on p.project_id=c.id and p.status='awaiting_acceptance'
  join public.proposal_revisions v on v.id=p.current_revision_id and v.respondent_id=c.participant
  where c.role='approver' and not exists(select 1 from public.proposal_decisions d where d.revision_id=v.id)
  union all
  select 'approval',a.id,c.id,c.workspace_id,c.name,c.contact_id,c.contact_name,c.email,
    d.name,v.sequence,a.sent_at,c.root||'/approval/'||a.id
  from contacts c join public.approval_request_approvers s on s.stakeholder_id=c.stakeholder and s.removed_at is null
  join public.approval_requests a on a.id=s.approval_request_id and a.project_id=c.id
  join public.design_assets d on d.id=a.design_asset_id join public.asset_versions v on v.id=a.version_id
  where c.role='approver' and a.status in ('pending','in_progress') and a.sent_at is not null
    and (a.expires_at is null or a.expires_at>now())
    and not exists(select 1 from public.approval_responses r where r.approval_request_id=a.id and r.approver_slot_id=s.id)
  union all
  select 'review',r.id,c.id,c.workspace_id,c.name,c.contact_id,c.contact_name,c.email,
    d.name,v.sequence,greatest(s.assigned_at,opened.occurred_at),c.root||'/review/'||r.id
  from contacts c join public.review_participants s on s.stakeholder_id=c.stakeholder and s.removed_at is null
  join public.reviews r on r.id=s.review_id and r.project_id=c.id
  join public.design_assets d on d.id=r.design_asset_id join public.asset_versions v on v.id=r.version_id
  left join lateral (select e.occurred_at from public.activity_events e where e.project_id=c.id
    and e.subject_id=r.id and e.event_type='review.opened' order by e.occurred_at desc limit 1) opened on true
  where c.role in ('reviewer','approver') and r.status in ('open','in_progress') and s.status in ('pending','commented')
$$;

create table public.crm_client_reminders (
  outbox_id uuid primary key references public.email_outbox(id) on delete cascade,
  client_id uuid not null references public.crm_clients(id) on delete cascade,
  contact_id uuid references public.crm_contacts(id) on delete set null,
  project_id uuid not null references public.projects(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  kind text not null,
  item_id uuid not null,
  label text not null,
  object_path text not null,
  last_reminded_at timestamptz not null default clock_timestamp()
);
create index crm_reminders_cooldown on public.crm_client_reminders(kind,item_id,last_reminded_at desc);
alter table public.crm_client_reminders enable row level security;
revoke all on public.crm_client_reminders from public,anon,authenticated;

create function public.crm_client_waiting(p_client uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg((to_jsonb(i)-'email')||jsonb_build_object(
    'days_waiting',greatest(0,floor(extract(epoch from (now()-i.requested_at))/86400)),
    'last_reminded_at',prior.last_reminded_at,
    'reminder_queued',coalesce(prior.queued,false),
    'can_remind',i.email is not null and (public.lign_is_workspace_admin(i.workspace_id)
        or public.lign_has_capability(i.project_id,i.workspace_id,'project.manage_access'))
  ) order by i.requested_at,i.item_id,i.contact_name),'[]'::jsonb)
  from public.crm_clients c cross join lateral public.crm_client_pending_items(c.id) i
  left join lateral (
    select max(greatest(r.last_reminded_at,o.sent_at)) as last_reminded_at,bool_or(o.status='queued') as queued from public.crm_client_reminders r
      join public.email_outbox o on o.id=r.outbox_id
      where r.kind=i.kind and r.item_id=i.item_id and o.status<>'failed'
  ) prior on true
  where c.id=p_client and public.crm_org_access(c.organization_id)
    and public.lign_has_capability(i.project_id,i.workspace_id,'project.view')
$$;

create function public.crm_remind_client(p_client uuid,p_kind text,p_item uuid,p_contact uuid)
returns void language plpgsql security definer set search_path='' as $$
declare item record; queued uuid; org uuid;
begin
  select organization_id into org from public.crm_clients where id=p_client;
  if public.crm_org_access(org) is not true then raise exception 'CRM access required' using errcode='42501'; end if;
  select * into item from public.crm_client_pending_items(p_client)
    where kind=p_kind and item_id=p_item and contact_id=p_contact;
  if not found or item.email is null or not (
    public.lign_is_workspace_admin(item.workspace_id) or public.lign_has_capability(item.project_id,item.workspace_id,'project.manage_access')
  ) then raise exception 'This request is no longer available to remind.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('crm:reminder:'||p_kind||':'||p_item,0));
  if not exists(select 1 from public.crm_client_pending_items(p_client)
      where kind=p_kind and item_id=p_item and contact_id=p_contact and email=item.email) then
    raise exception 'This contact is no longer waiting on a response.' using errcode='PT409';
  end if;
  if exists(select 1 from public.crm_client_reminders r join public.email_outbox o on o.id=r.outbox_id
    where r.kind=p_kind and r.item_id=p_item and (o.status='queued'
      or (o.status='sent' and o.sent_at>clock_timestamp()-interval '24 hours'))) then
    raise exception 'A reminder is already queued or was sent in the last 24 hours.' using errcode='PT409';
  end if;
  insert into public.email_outbox(to_email,template,payload)
    values(item.email,'crm_approval_reminder',jsonb_build_object('name',item.contact_name,'item',item.item_name,
      'version',item.version,'project',item.project_name,'path',item.path,'kind',item.kind)) returning id into queued;
  insert into public.crm_client_reminders(outbox_id,client_id,contact_id,project_id,actor_id,kind,item_id,label,object_path)
    values(queued,p_client,p_contact,item.project_id,auth.uid(),p_kind,p_item,
      item.item_name||coalesce(' V'||item.version,'')||' · '||item.contact_name,item.path);
end $$;

create function public.crm_reminder_is_current(p_outbox uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.crm_client_reminders r join public.email_outbox o on o.id=r.outbox_id
    cross join lateral public.crm_client_pending_items(r.client_id) i
    where r.outbox_id=p_outbox and o.status='queued' and r.kind=i.kind and r.item_id=i.item_id
      and r.contact_id=i.contact_id and i.email=o.to_email::text)
$$;

create function public.crm_record_sent_reminder()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.crm_client_events(client_id,actor_id,event_type,label,project_id,object_path,created_at)
    select client_id,actor_id,'reminder.sent',label,project_id,object_path,new.sent_at
    from public.crm_client_reminders where outbox_id=new.id;
  return null;
end $$;
create trigger crm_record_sent_reminder after update of status on public.email_outbox for each row
  when (old.status is distinct from new.status and new.status='sent' and new.template='crm_approval_reminder')
  execute function public.crm_record_sent_reminder();

revoke all on function public.crm_client_pending_items(uuid),public.crm_client_waiting(uuid),
  public.crm_remind_client(uuid,text,uuid,uuid),public.crm_reminder_is_current(uuid),public.crm_record_sent_reminder()
  from public,anon,authenticated;
grant execute on function public.crm_client_waiting(uuid),public.crm_remind_client(uuid,text,uuid,uuid) to authenticated;
grant execute on function public.crm_reminder_is_current(uuid) to service_role;

create function public.crm_client_timeline(p_client uuid,p_filter text default 'all',p_page integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with client as materialized (
    select id,organization_id from public.crm_clients where id=p_client and public.crm_org_access(organization_id)
  ), projects as materialized (
    select p.*,'/workspace/'||p.workspace_id||'/project/'||p.id as root from public.projects p join client c on c.id=p.client_id
    where public.lign_has_capability(p.id,p.workspace_id,'project.view')
  ), project_events as (
    select e.id::text as key,e.actor_profile_id as actor,
      case when event.kind='approval.responded' then case e.subject_label
        when 'approved' then 'approval.contact_approved' when 'rejected' then 'approval.contact_rejected' else 'approval.responded' end
      else event.kind end as type,p.id as project_id,p.name as project_name,
      e.occurred_at as at,
      case
        when event.kind='project.created' then p.name
        when event.kind like 'brief.%' then 'Project brief'||coalesce(' V'||br.number,'')
        when event.kind like 'proposal.%' then 'Design proposal'||coalesce(' V'||pr.number,'')
        when v.id is not null then da.name||' V'||v.sequence
        else coalesce(nullif(r.name,''),nullif(e.subject_label,''),p.name)
      end as label,
      p.root||case
        when event.kind like 'brief.%' then '/brief'
        when event.kind like 'proposal.%' then '/proposal'
        when v.id is not null then '/asset/'||da.id||'/v/'||v.id
        when r.id is not null then '/release/'||r.id
        else '/overview' end as path,
      event.kind in ('brief.agreed','brief.approver_responded','brief.changes_requested','proposal.accepted','proposal.changes_requested',
        'approval.approved','approval.rejected','approval.responded') as decision
    from projects p join public.activity_events e on e.project_id=p.id
    cross join lateral (select case when e.event_type='project.updated' then e.payload->>'planning_action' else e.event_type end as kind) event
    left join public.project_brief_revisions br on event.kind like 'brief.%' and br.project_id=p.id
      and (br.id=e.subject_id or br.id::text=e.payload->>'revision_id')
    left join public.proposal_revisions pr on event.kind like 'proposal.%' and pr.project_id=p.id
      and (pr.id=e.subject_id or pr.id::text=coalesce(e.payload->>'revision_id',e.payload->>'subject_id'))
    left join public.approval_responses response on e.subject_kind='approval_response' and response.id=e.subject_id
    left join public.approval_requests a on a.id=case when e.subject_kind='approval_request' then e.subject_id else response.approval_request_id end
      and a.project_id=p.id
    left join public.asset_versions v on v.id=case when e.subject_kind in ('asset_version','version') then e.subject_id else a.version_id end
      and public.lign_can_read_design_version(v.id)
    left join public.design_assets da on da.id=v.design_asset_id and da.project_id=p.id
    left join public.releases r on e.subject_kind='release' and r.id=e.subject_id and r.project_id=p.id
    where event.kind in ('project.created','brief.request_agreement','brief.agreed','brief.approver_responded','brief.changes_requested',
      'proposal.accepted','proposal.changes_requested','proposal.request_acceptance','version.published','version.shared',
      'approval.sent','approval.approved','approval.rejected','approval.responded','release.created','release.finalized','release.released','release.published')
      and (event.kind not like 'approval.%' or v.id is not null)
      and (event.kind not like 'version.%' or v.id is not null)
      and (event.kind not like 'release.%' or public.lign_has_capability(p.id,p.workspace_id,'release.view'))
      and (event.kind<>'approval.responded' or e.subject_label in ('approved','rejected','changes_requested'))
  ), design_shares as (
    select s.id::text as key,s.actor_id as actor,'version.shared'::text as type,p.id as project_id,p.name as project_name,s.created_at as at,
      d.name||' V'||v.sequence as label,p.root||'/asset/'||d.id||'/v/'||v.id as path,false as decision
    from projects p join public.asset_versions v on v.project_id=p.id
    join public.design_assets d on d.id=v.design_asset_id
    join public.design_share_events s on s.version_id=v.id and s.action='shared'
    join public.project_participants pp on pp.id=s.participant_id and pp.stakeholder_id is not null
    where public.lign_can_read_design_version(v.id)
  ), delivered as (
    select p.id::text||':delivered' as key,r.actor as actor,'project.delivered'::text as type,p.id as project_id,p.name as project_name,
      r.released_at as at,p.name as label,p.root||'/delivery' as path,false as decision
    from projects p join lateral (
      select r.released_at,coalesce(r.published_by_profile_id,e.actor_profile_id) as actor from public.releases r
      left join lateral (select a.actor_profile_id from public.activity_events a where a.project_id=p.id and a.subject_kind='release'
        and a.subject_id=r.id and a.event_type in ('release.finalized','release.released','release.published') order by a.occurred_at desc limit 1) e on true
      where r.project_id=p.id and r.release_type='final' and r.status='released'
      order by r.released_at desc nulls last,r.id limit 1
    ) r on r.released_at is not null
    cross join lateral (select public.get_project_scope_milestones(p.id) as milestone) scope
    where (scope.milestone->>'deliveryVisible')::boolean and (
      scope.milestone->>'mode'='legacy' or (scope.milestone->>'mode'='agreed' and
        (scope.milestone->>'issued')::int>0 and (scope.milestone->>'issued')::int=
        (select count(*) from jsonb_array_elements(coalesce(nullif(scope.milestone->'statuses','null'::jsonb),'[]'::jsonb)) s where s->>'status'<>'removed'))
    )
  ), events as (
    select e.*,null::text as body,null::timestamptz as edited,false as pinned from project_events e
    union all
    select e.*,null,null,false from delivered e
    union all
    select e.*,null,null,false from design_shares e
    union all
    select e.id::text,e.actor_id,e.event_type,e.project_id,p.name,e.created_at,e.label,
      coalesce(e.object_path,'#client-contacts'),false,null,null,false
    from client c join public.crm_client_events e on e.client_id=c.id left join projects p on p.id=e.project_id
    where e.project_id is null or p.id is not null
    union all
    select e.id::text,e.created_by,'enquiry.created',null,null,e.created_at,e.title,'/crm/enquiries/'||e.id||'?org='||c.organization_id,false,null,null,false
    from client c join public.crm_enquiries e on e.client_id=c.id
    union all
    select 'enquiry:'||h.id,h.actor_id,'enquiry.'||h.event,p.id,p.name,h.created_at,
      e.title||case when h.event='stage_changed' then ' · '||case h.detail->>'to'
        when 'new' then 'New' when 'contacted' then 'Contacted' when 'proposal_sent' then 'Proposal sent'
        when 'won' then 'Won' when 'lost' then 'Lost' else 'Stage updated' end else '' end,
      '/crm/enquiries/'||e.id||'?org='||c.organization_id,false,null,null,false
    from client c join public.crm_enquiries e on e.client_id=c.id join public.crm_history h on h.enquiry_id=e.id
    left join projects p on p.id::text=h.detail->>'projectId' where h.event in ('stage_changed','converted')
    union all
    select n.id::text,n.author_id,'note',null,null,n.created_at,'Note','#client-note-'||n.id,false,n.body,n.edited_at,n.is_pinned
    from client c join public.crm_client_notes n on n.client_id=c.id
  ), page as (
    select e.*,coalesce(nullif(pr.display_name,''),pr.email::text,'System') as actor_name,
      e.type='note' and e.actor=auth.uid() as can_edit,
      e.type='note' and (e.actor=auth.uid() or public.lign_is_org_admin(c.organization_id)) as can_delete
    from events e cross join client c left join public.profiles pr on pr.id=e.actor
    where p_filter='all' or (p_filter='decisions' and e.decision) or (p_filter='notes' and e.type='note')
    order by e.pinned desc,e.at desc,e.key desc limit 21 offset (20::bigint*greatest(0,p_page))
  )
  select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(q) order by q.pinned desc,q.at desc,q.key desc)
    from (select * from page limit 20) q),'[]'::jsonb),'hasMore',(select count(*)>20 from page))
$$;

revoke all on function public.crm_client_timeline(uuid,text,integer) from public,anon,authenticated;
grant execute on function public.crm_client_timeline(uuid,text,integer) to authenticated;
create or replace function public.crm_manage_record(p_org uuid,p_kind text,p_id uuid,p_action text,p_target uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare c public.crm_clients; e public.crm_enquiries;
begin
  if public.crm_org_access(p_org) is not true then raise exception 'CRM access required' using errcode='42501'; end if;
  if p_kind='enquiry' and p_action='delete' then
    select * into e from public.crm_enquiries where id=p_id and organization_id=p_org for update;
    if not found or (not public.lign_is_org_admin(p_org) and e.created_by is distinct from auth.uid()) then
      raise exception 'Only the enquiry creator or studio leadership can delete it.' using errcode='42501'; end if;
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

create function public.claim_crm_reminder_batch()
returns setof public.email_outbox
language plpgsql security definer set search_path = ''
as $$
begin
  update public.email_outbox
    set status = 'failed', locked_until = null, lock_token = null, last_error = 'Delivery attempts exhausted'
    where template='crm_approval_reminder'
      and status = 'queued' and attempts >= 5 and (locked_until is null or locked_until < now());
  return query
  with jobs as (
    select id from public.email_outbox
    where template='crm_approval_reminder'
      and status = 'queued' and attempts < 5 and (locked_until is null or locked_until < now())
    order by created_at, id limit 10 for update skip locked
  )
  update public.email_outbox q
    set locked_until = now() + interval '10 minutes', lock_token = gen_random_uuid(), attempts = q.attempts + 1
    from jobs where q.id = jobs.id returning q.*;
end;
$$;

revoke all on function public.claim_crm_reminder_batch() from public,anon,authenticated;
grant execute on function public.claim_crm_reminder_batch() to service_role;
notify pgrst, 'reload schema';
