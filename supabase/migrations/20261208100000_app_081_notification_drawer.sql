-- The drawer is a personal projection of the existing notification store.
create function public.notification_drawer_recipient_access(
  p_recipient uuid, p_notification_type text, p_event_type text, p_project uuid, p_workspace uuid
)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_recipient=auth.uid() and (
    p_notification_type='drawer.invitation'
    or (p_event_type in ('brief.mentioned','brief.request_agreement','brief.agreed','brief.changes_requested',
      'proposal.request_acceptance','proposal.accepted','proposal.changes_requested')
      and public.lign_has_capability(p_project,p_workspace,'project.view'))
  );
$$;
revoke all on function public.notification_drawer_recipient_access(uuid,text,text,uuid,uuid) from public,anon;
grant execute on function public.notification_drawer_recipient_access(uuid,text,text,uuid,uuid) to authenticated;

-- Realtime delivers the same specifically addressed records the drawer can read.
create policy notification_drawer_recipient_select on public.notifications for select to authenticated
  using (public.notification_drawer_recipient_access(recipient_profile_id,notification_type,event_type,project_id,workspace_id));
alter policy vp_notifications_scope on public.notifications using (
  public.lign_design_row_visible('notifications',to_jsonb(notifications))
  or public.notification_drawer_recipient_access(recipient_profile_id,notification_type,event_type,project_id,workspace_id)
);

create function public.notification_drawer_items(p_org uuid)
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
        when n.event_type='brief.assigned' then 'assignments'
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
revoke all on function public.notification_drawer_items(uuid) from public,anon,authenticated;

create function public.list_notification_drawer(
  p_org uuid default null, p_unread boolean default false, p_archived boolean default false,
  p_project uuid default null, p_type text default null, p_before timestamptz default null,
  p_before_id uuid default null, p_limit integer default 20, p_timezone text default 'UTC',
  p_notification_id uuid default null
)
returns jsonb language sql stable security definer set search_path = '' as $$
  with visible as materialized (select * from public.notification_drawer_items(p_org)),
  filtered as (
    select *, ((notification).created_at at time zone coalesce(
      (select name from pg_catalog.pg_timezone_names where name=p_timezone), 'UTC'))::date as local_day
    from visible
    where ((notification).archived_at is not null)=p_archived
      and (p_project is null or (notification).project_id=p_project)
      and (p_type is null or kind=p_type)
  ),
  bundles as (
    select (array_agg((notification).id order by (notification).created_at desc,(notification).id desc))[1] as newest,
      array_agg((notification).id order by (notification).created_at desc,(notification).id desc) as ids,
      array_agg(distinct version_number order by version_number) filter (where version_number is not null) as versions,
      bool_or((notification).read_at is null) as unread
    from filtered
    group by (notification).actor_profile_id,(notification).event_type,outcome,object_key,local_day
  ),
  limited as (
    select f.*, b.ids, b.versions, b.unread
    from filtered f join bundles b on b.newest=(f.notification).id
    where (not p_unread or b.unread)
      and (p_notification_id is null or p_notification_id=any(b.ids))
      and (p_before is null or ((f.notification).created_at,(f.notification).id)<(p_before,p_before_id))
    order by (f.notification).created_at desc,(f.notification).id desc
    limit least(greatest(p_limit,1),50)+1
  ),
  page as (
    select * from limited order by (notification).created_at desc,(notification).id desc
    limit least(greatest(p_limit,1),50)
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(
      to_jsonb(notification) || jsonb_build_object('kind',kind,'project_name',project_name,'object_name',object_name,
        'version_id',version_id,'version_number',version_number,'outcome',outcome,'excerpt',excerpt,
        'ids',ids,'versions',coalesce(versions,'{}'::integer[]),'unread',unread,'action_required',action_required)
      order by (notification).created_at desc,(notification).id desc) from page), '[]'::jsonb),
    'unread_count', (select count(*) from visible where (notification).read_at is null and (notification).archived_at is null),
    'next_cursor', case when (select count(*) from limited) > least(greatest(p_limit,1),50)
      then (select jsonb_build_object('created_at',(notification).created_at,'id',(notification).id)
        from page order by (notification).created_at,(notification).id limit 1) end,
    'projects', coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by p.name,p.id)
      from (select distinct (notification).project_id as id,project_name as name from visible
        where (notification).project_id is not null) p), '[]'::jsonb)
  );
$$;
revoke all on function public.list_notification_drawer(uuid,boolean,boolean,uuid,text,timestamptz,uuid,integer,text,uuid) from public,anon;
grant execute on function public.list_notification_drawer(uuid,boolean,boolean,uuid,text,timestamptz,uuid,integer,text,uuid) to authenticated;

create function public.update_notification_drawer(p_org uuid,p_action text,p_ids uuid[] default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_action is null or p_action not in ('read','unread','archive','read_all')
    or (p_ids is null and p_action<>'read_all') then
    raise exception 'Invalid notification action' using errcode='22023';
  end if;
  perform set_config('lign.allow_notification_rpc_write','true',true);
  update public.notifications n set
    read_at=case when p_action='unread' then null else coalesce(n.read_at,now()) end,
    archived_at=case when p_action='archive' then coalesce(n.archived_at,now()) else n.archived_at end
  where n.id in (
    select (notification).id from public.notification_drawer_items(p_org)
    where case when p_action='read_all' then (notification).archived_at is null and (notification).read_at is null
      else (notification).id=any(p_ids) end
  );
  perform set_config('lign.allow_notification_rpc_write','false',true);
end;
$$;
revoke all on function public.update_notification_drawer(uuid,text,uuid[]) from public,anon;
grant execute on function public.update_notification_drawer(uuid,text,uuid[]) to authenticated;

-- Extend the existing event router for brief/proposal decisions and invitations.
create function public.route_drawer_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  event_name text := case when new.event_type='project.updated' then new.payload->>'planning_action' else new.event_type end;
  recipients uuid[];
  version uuid;
  kind text;
  target_kind text;
begin
  if event_name in ('workspace.member.invited','stakeholder.invited') then
    kind := 'drawer.invitation';
    target_kind := 'invitation';
    select array_agg(p.id) into recipients from public.profiles p
    where lower(p.email::text)=lower(coalesce(new.subject_snapshot->>'email',new.subject_label));
  elsif event_name in ('approval.approved','approval.rejected') then
    kind := case when event_name='approval.approved' then 'approval.approved_your_request' else 'approval.rejected_your_request' end;
    target_kind := 'approval';
    select array_agg(public.lign_design_participant_user(pp.id,new.project_id)) into recipients
    from public.project_participants pp
    where pp.project_id=new.project_id and pp.status='active' and pp.role='lead'
      and public.lign_design_team_for(new.project_id,public.lign_design_participant_user(pp.id,new.project_id));
  elsif event_name in ('brief.submit','brief.request_agreement','brief.agreed','brief.changes_requested',
      'proposal.submit','proposal.request_acceptance','proposal.accepted','proposal.changes_requested') then
    kind := event_name;
    target_kind := split_part(event_name,'.',1);
    version := nullif(new.payload->>'revision_id','')::uuid;
    if event_name='brief.request_agreement' then
      select array_agg(user_id) into recipients from public.brief_revision_approvers where revision_id=version;
    elsif event_name='proposal.request_acceptance' then
      select array[public.lign_brief_respondent_user(respondent_id,new.project_id)] into recipients
      from public.project_proposals where project_id=new.project_id;
    else
      select array_agg(distinct recipient) into recipients from (
        select public.lign_design_participant_user(pp.id,new.project_id) as recipient
        from public.project_participants pp where pp.project_id=new.project_id and pp.role='lead' and pp.status='active'
        union
        select b.created_by from public.project_briefs b where target_kind='brief' and b.project_id=new.project_id
        union
        select p.created_by from public.project_proposals p where target_kind='proposal' and p.project_id=new.project_id
      ) people;
    end if;
  else
    return new;
  end if;
  insert into public.notifications(workspace_id,project_id,recipient_profile_id,source_event_id,event_type,notification_type,
    category,subject_kind,subject_id,actor_profile_id,payload)
  select new.workspace_id,new.project_id,uid,new.id,event_name,kind,
    case when event_name in ('brief.submit','brief.request_agreement','proposal.submit','proposal.request_acceptance')
      then 'assigned_to_me' else 'project_activity' end,
    new.subject_kind,new.subject_id,new.actor_profile_id,
    jsonb_build_object('actor_display_name',actor.display_name,
      'deep_link',jsonb_build_object('kind',target_kind,'id',new.subject_id))
  from unnest(recipients) uid
  left join public.profiles actor on actor.id=new.actor_profile_id
  where uid is not null and uid is distinct from new.actor_profile_id
  on conflict (recipient_profile_id,source_event_id,notification_type) where archived_at is null do nothing;
  return new;
end;
$$;
revoke all on function public.route_drawer_activity() from public,anon,authenticated;
create trigger activity_drawer_notifications after insert on public.activity_events
  for each row execute function public.route_drawer_activity();

-- A design comment alerts the lead and the person whose version is being reviewed.
-- Chat uses its separate mention-only path.
create function public.route_drawer_design_comment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_asset uuid;
  v_version uuid;
  v_project uuid;
  v_event uuid;
  recipients uuid[];
  mentioned uuid[];
begin
  select coalesce(new.target_version_id,
      (select version_id from public.reviews where id=new.target_review_id),
      (select version_id from public.approval_requests where id=new.target_approval_request_id),
      (select asset_version_id from public.annotations where id=new.target_annotation_id)),
    new.target_design_asset_id
    into v_version,v_asset;
  if v_version is not null then
    select design_asset_id into v_asset from public.asset_versions where id=v_version;
  end if;
  select project_id into v_project from public.design_assets where id=v_asset and workspace_id=new.workspace_id;
  if v_project is null then return new; end if;
  select array_agg(distinct recipient) into recipients from (
    select public.lign_design_participant_user(pp.id,v_project) recipient from public.project_participants pp
      where pp.project_id=v_project and pp.role='lead' and pp.status='active'
    union
    select author_id from public.design_version_reviews where version_id=v_version
    union
    select author_profile_id from public.asset_versions where id=v_version
    union
    select published_by_profile_id from public.asset_versions where id=v_version
    union
    select created_by_profile_id from public.design_assets where id=v_asset
  ) people where recipient is not null and recipient<>new.author_profile_id
    and public.lign_design_team_for(v_project,recipient);
  if new.target_design_asset_id is null and strpos(new.body,'@')>0 then
    select array_agg(p.id) into mentioned from public.profiles p
    where p.id<>new.author_profile_id and nullif(trim(p.display_name),'') is not null
      and strpos(new.body,'@'||p.display_name)>0
      and substr(new.body,strpos(new.body,'@'||p.display_name)+length(p.display_name)+1,1) !~ '[[:alnum:]_]'
      and public.lign_design_team_for(v_project,p.id);
  end if;
  if coalesce(cardinality(recipients),0)+coalesce(cardinality(mentioned),0)=0 then return new; end if;

  insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id)
  values(new.workspace_id,v_project,'comment.on_your_work',new.author_profile_id,'user','comment',new.id) returning id into v_event;

  insert into public.notifications(workspace_id,project_id,recipient_profile_id,source_event_id,event_type,notification_type,
    category,subject_kind,subject_id,actor_profile_id,payload)
  select new.workspace_id,v_project,uid,v_event,'comment.on_your_work','comment.on_your_work',
    'project_activity','comment',new.id,new.author_profile_id,
    jsonb_build_object('actor_display_name',actor.display_name,'deep_link',jsonb_build_object('kind','comment','id',new.id))
  from unnest(recipients) uid
  left join public.profiles actor on actor.id=new.author_profile_id
  where not (uid=any(coalesce(mentioned,'{}'::uuid[])))
    and (new.target_design_asset_id is null
      or coalesce(strpos(new.body,'@'||(select display_name from public.profiles where id=uid)),0)=0);

  insert into public.notifications(workspace_id,project_id,recipient_profile_id,source_event_id,event_type,notification_type,
    category,subject_kind,subject_id,actor_profile_id,payload)
  select new.workspace_id,v_project,uid,v_event,'comment.mentioned','drawer.comment_mentioned',
    'mentions','comment',new.id,new.author_profile_id,
    jsonb_build_object('actor_display_name',actor.display_name,'deep_link',jsonb_build_object('kind','comment','id',new.id))
  from unnest(mentioned) uid
  left join public.profiles actor on actor.id=new.author_profile_id;
  return new;
end;
$$;
revoke all on function public.route_drawer_design_comment() from public,anon,authenticated;
create trigger comment_drawer_notifications after insert on public.comments
  for each row execute function public.route_drawer_design_comment();

create function public.route_drawer_brief_note()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
  v_event uuid;
  v_text text := new.body;
  v_thread jsonb;
  recipients uuid[];
begin
  if strpos(v_text,'@')=0 then return new; end if;
  if starts_with(v_text,E'LIGN_BRIEF_THREAD_V1\n') then
    begin
      v_thread := substr(v_text,length(E'LIGN_BRIEF_THREAD_V1\n')+1)::jsonb;
      v_text := coalesce(v_thread->>'text','');
    exception when invalid_text_representation then
      return new;
    end;
  end if;
  select workspace_id into v_workspace from public.projects where id=new.project_id and archived_at is null;
  if v_workspace is null then return new; end if;
  select array_agg(p.id) into recipients from public.profiles p
  where p.id<>new.author_id and nullif(trim(p.display_name),'') is not null
    and strpos(v_text,'@'||p.display_name)>0
    and substr(v_text,strpos(v_text,'@'||p.display_name)+length(p.display_name)+1,1) !~ '[[:alnum:]_]'
    and (
      public.lign_design_team_for(new.project_id,p.id)
      or exists(select 1 from unnest(public.brief_selected_approvers(new.project_id)) approver
        where public.lign_brief_respondent_user(approver,new.project_id)=p.id)
    );
  if coalesce(cardinality(recipients),0)=0 then return new; end if;
  insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id)
  values(v_workspace,new.project_id,'brief.mentioned',new.author_id,'user','brief_note',new.id) returning id into v_event;
  insert into public.notifications(workspace_id,project_id,recipient_profile_id,source_event_id,event_type,notification_type,
    category,subject_kind,subject_id,actor_profile_id,payload)
  select v_workspace,new.project_id,uid,v_event,'brief.mentioned','brief.mentioned','mentions','brief_note',new.id,new.author_id,
    jsonb_build_object('actor_display_name',actor.display_name,'excerpt',left(v_text,240),
      'deep_link',jsonb_build_object('kind','brief','id',new.id,'extra',jsonb_build_object('question',v_thread->>'questionId')))
  from unnest(recipients) uid
  left join public.profiles actor on actor.id=new.author_id;
  return new;
end;
$$;
revoke all on function public.route_drawer_brief_note() from public,anon,authenticated;
create trigger brief_note_drawer_notifications after insert on public.project_brief_notes
  for each row execute function public.route_drawer_brief_note();

create function public.route_drawer_brief_assignments()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_previous jsonb;
  v_user uuid;
  v_event uuid;
begin
  if tg_op='UPDATE' then v_previous:=old.document; end if;
  for v_item in select value from jsonb_array_elements(new.document->'items')
    where value->>'kind' in ('mandatory','preference')
      and nullif(value->>'ownerProfileId','') is not null
  loop
    v_user := (v_item->>'ownerProfileId')::uuid;
    if v_user is not distinct from auth.uid()
      or not public.lign_design_team_for(new.project_id,v_user)
      or exists(select 1 from jsonb_array_elements(v_previous->'items') item
        where item->>'id'=v_item->>'id' and item->>'ownerProfileId'=v_user::text)
    then continue; end if;
    insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id)
    values(new.workspace_id,new.project_id,'brief.assigned',auth.uid(),'user','project',new.project_id)
    returning id into v_event;
    insert into public.notifications(workspace_id,project_id,recipient_profile_id,source_event_id,event_type,notification_type,
      category,subject_kind,subject_id,actor_profile_id,payload)
    select new.workspace_id,new.project_id,v_user,v_event,'brief.assigned','brief.assigned',
      'assigned_to_me','project',new.project_id,p.id,
      jsonb_build_object('actor_display_name',p.display_name,'object_name',v_item->>'title','item_id',v_item->>'id',
        'deep_link',jsonb_build_object('kind','brief','id',new.project_id))
    from public.profiles p where p.id=auth.uid();
  end loop;
  return new;
end;
$$;
revoke all on function public.route_drawer_brief_assignments() from public,anon,authenticated;
create trigger brief_drawer_assignments after insert or update of document on public.project_briefs
  for each row execute function public.route_drawer_brief_assignments();
