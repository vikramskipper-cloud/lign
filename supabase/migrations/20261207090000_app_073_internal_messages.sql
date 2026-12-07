-- Workspace and project discussions are independent from document comments.
create table public.chat_messages (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id),
  project_id uuid,
  author_id uuid not null references public.profiles(id),
  client_id uuid not null,
  body text not null check (length(trim(body)) between 1 and 4000),
  mentions text[] not null default '{}',
  created_at timestamptz not null default now(),
  foreign key (project_id, workspace_id) references public.projects(id, workspace_id),
  unique (author_id, client_id)
);
create index chat_messages_scope_idx on public.chat_messages(workspace_id, project_id, id desc);

create table public.chat_read_positions (
  workspace_id uuid not null references public.workspaces(id),
  project_id uuid,
  profile_id uuid not null references public.profiles(id),
  message_id bigint not null references public.chat_messages(id),
  foreign key (project_id, workspace_id) references public.projects(id, workspace_id),
  unique nulls not distinct (workspace_id, project_id, profile_id)
);
alter table public.chat_messages enable row level security;
alter table public.chat_read_positions enable row level security;
revoke all on public.chat_messages, public.chat_read_positions from public, anon, authenticated;
grant select on public.chat_messages to authenticated;

-- Only studio members with a direct internal assignment or inherited leadership
-- can participate. A stakeholder assignment can never authorize internal chat.
create function public.can_use_internal_chat(p_workspace_id uuid, p_project_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.workspaces w
    join public.organization_members o on o.organization_id = w.organization_id
      and o.user_id = p_user_id and o.status = 'active'
    left join public.workspace_members wm on wm.workspace_id = w.id
      and wm.user_id = p_user_id and wm.status = 'active'
    where w.id = p_workspace_id and w.status = 'active' and (
      (p_project_id is null and (o.role in ('owner', 'admin') or wm.id is not null))
      or (p_project_id is not null and exists (
        select 1 from public.projects p where p.id = p_project_id and p.workspace_id = w.id
          and p.archived_at is null and p.status <> 'archived'
          and (o.role in ('owner', 'admin') or wm.role in ('owner', 'admin') or exists (
            select 1 from public.project_participants pp where pp.project_id = p.id
              and pp.workspace_member_id = wm.id and pp.status = 'active'
          ))
      ))
    )
  );
$$;

create function public.can_open_internal_chat(p_workspace_id uuid, p_project_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.can_use_internal_chat(p_workspace_id, p_project_id, auth.uid());
$$;
revoke all on function public.can_use_internal_chat(uuid, uuid, uuid), public.can_open_internal_chat(uuid, uuid)
from public, anon, authenticated;
grant execute on function public.can_open_internal_chat(uuid, uuid) to authenticated;

create policy chat_messages_internal_read on public.chat_messages for select to authenticated
using (public.can_open_internal_chat(workspace_id, project_id));
alter publication supabase_realtime add table public.chat_messages;

create function public.list_internal_chats(p_organization_id uuid)
returns table(
  workspace_id uuid, project_id uuid, workspace_name text, title text,
  last_message_at timestamptz, unread boolean
)
language sql stable security definer set search_path = ''
as $$
  with scopes as (
    select w.id as workspace_id, null::uuid as project_id, w.name as workspace_name, w.name as title
    from public.workspaces w where w.organization_id = p_organization_id
    union all
    select w.id, p.id, w.name, p.name
    from public.workspaces w join public.projects p on p.workspace_id = w.id
    where w.organization_id = p_organization_id and p.archived_at is null and p.status <> 'archived'
  )
  select s.workspace_id, s.project_id, s.workspace_name, s.title, latest.created_at,
    exists (
      select 1 from public.chat_messages m where m.workspace_id = s.workspace_id
        and m.project_id is not distinct from s.project_id
        and m.id > coalesce(position.message_id, 0) and m.author_id <> auth.uid()
    )
  from scopes s
  left join lateral (
    select m.created_at from public.chat_messages m where m.workspace_id = s.workspace_id
      and m.project_id is not distinct from s.project_id order by m.id desc limit 1
  ) latest on true
  left join public.chat_read_positions position on position.workspace_id = s.workspace_id
    and position.project_id is not distinct from s.project_id and position.profile_id = auth.uid()
  where public.can_open_internal_chat(s.workspace_id, s.project_id)
  order by latest.created_at desc nulls last, lower(s.title), s.workspace_id, s.project_id;
$$;

create function public.list_internal_chat_messages(p_workspace_id uuid, p_project_id uuid, p_before bigint default null)
returns table(id bigint, author_id uuid, author_name text, body text, mentions text[], created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.can_open_internal_chat(p_workspace_id, p_project_id) then
    raise exception 'Internal chat access is required.' using errcode = '42501';
  end if;
  return query select m.id, m.author_id, coalesce(profile.display_name, 'Studio member'),
    m.body, m.mentions, m.created_at
  from public.chat_messages m join public.profiles profile on profile.id = m.author_id
  where m.workspace_id = p_workspace_id and m.project_id is not distinct from p_project_id
    and (p_before is null or m.id < p_before)
  order by m.id desc limit 50;
end;
$$;

create function public.list_internal_chat_people(p_workspace_id uuid, p_project_id uuid)
returns table(id uuid, name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.can_open_internal_chat(p_workspace_id, p_project_id) then
    raise exception 'Internal chat access is required.' using errcode = '42501';
  end if;
  return query select p.id, coalesce(p.display_name, 'Studio member')
  from public.workspaces w join public.organization_members o on o.organization_id = w.organization_id
    and o.status = 'active' join public.profiles p on p.id = o.user_id
  where w.id = p_workspace_id and p.id <> auth.uid()
    and public.can_use_internal_chat(p_workspace_id, p_project_id, p.id)
  order by p.display_name, p.id;
end;
$$;

create function public.send_internal_chat_message(
  p_workspace_id uuid, p_project_id uuid, p_client_id uuid, p_body text, p_mentions uuid[] default '{}'
)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  message_id bigint;
  event_id uuid;
  recipients uuid[];
  names text[];
  actor text;
  chat_name text;
begin
  if not public.can_open_internal_chat(p_workspace_id, p_project_id) then
    raise exception 'Internal chat access is required.' using errcode = '42501';
  end if;
  if p_client_id is null or nullif(trim(p_body), '') is null or length(trim(p_body)) > 4000
    or cardinality(p_mentions) > 20 then
    raise exception 'Write a message of up to 4000 characters and select up to 20 mentions.' using errcode = '22023';
  end if;
  -- Order IDs within each chat even when two team members send concurrently.
  perform pg_advisory_xact_lock(hashtextextended('lign:chat:' || p_workspace_id || ':' || coalesce(p_project_id::text, 'team'), 73));
  if not public.can_open_internal_chat(p_workspace_id, p_project_id) then
    raise exception 'Internal chat access is required.' using errcode = '42501';
  end if;
  select m.id into message_id from public.chat_messages m where m.author_id = caller
    and m.client_id = p_client_id and m.workspace_id = p_workspace_id
    and m.project_id is not distinct from p_project_id;
  if found then return message_id; end if;

  recipients := array(select distinct uid from unnest(p_mentions) uid where uid <> caller);
  if exists (select 1 from unnest(recipients) uid where not public.can_use_internal_chat(p_workspace_id, p_project_id, uid)) then
    raise exception 'One or more mentions are outside this conversation.' using errcode = '42501';
  end if;
  select coalesce(array_agg(coalesce(display_name, 'Studio member') order by display_name, id), '{}') into names
  from public.profiles where id = any(recipients);
  insert into public.chat_messages(workspace_id, project_id, author_id, client_id, body, mentions)
  values (p_workspace_id, p_project_id, caller, p_client_id, trim(p_body), names)
  returning id into message_id;

  if cardinality(recipients) > 0 then
    select coalesce(display_name, 'Studio member') into actor from public.profiles where id = caller;
    select coalesce(p.name, w.name || ' team chat') into chat_name
      from public.workspaces w left join public.projects p on p.id = p_project_id
      where w.id = p_workspace_id;
    insert into public.activity_events(workspace_id, project_id, event_type, actor_profile_id, actor_kind, subject_kind)
    values (p_workspace_id, p_project_id, 'chat.mentioned', caller, 'user', 'chat_message') returning id into event_id;
    insert into public.notifications(workspace_id, project_id, recipient_profile_id, source_event_id,
      event_type, notification_type, category, subject_kind, subject_label, actor_profile_id, payload)
    select p_workspace_id, p_project_id, uid, event_id,
      'chat.mentioned', 'chat.mentioned', 'mentions', 'chat_message', chat_name, caller,
      jsonb_build_object('actor_display_name', actor, 'deep_link', jsonb_build_object(
        'kind', 'chat_message', 'id', message_id::text, 'workspace_id', p_workspace_id, 'project_id', p_project_id))
    from unnest(recipients) uid;
  end if;
  return message_id;
end;
$$;

create function public.mark_internal_chat_read(p_workspace_id uuid, p_project_id uuid, p_message_id bigint)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.can_open_internal_chat(p_workspace_id, p_project_id) or not exists (
    select 1 from public.chat_messages m where m.id = p_message_id and m.workspace_id = p_workspace_id
      and m.project_id is not distinct from p_project_id
  ) then raise exception 'Internal chat access is required.' using errcode = '42501'; end if;
  insert into public.chat_read_positions as position(workspace_id, project_id, profile_id, message_id)
  values (p_workspace_id, p_project_id, auth.uid(), p_message_id)
  on conflict (workspace_id, project_id, profile_id) do update set message_id = excluded.message_id
  where position.message_id < excluded.message_id;
end;
$$;

revoke all on function public.list_internal_chats(uuid), public.list_internal_chat_messages(uuid, uuid, bigint),
  public.list_internal_chat_people(uuid, uuid), public.send_internal_chat_message(uuid, uuid, uuid, text, uuid[]),
  public.mark_internal_chat_read(uuid, uuid, bigint) from public, anon, authenticated;
grant execute on function public.list_internal_chats(uuid), public.list_internal_chat_messages(uuid, uuid, bigint),
  public.list_internal_chat_people(uuid, uuid), public.send_internal_chat_message(uuid, uuid, uuid, text, uuid[]),
  public.mark_internal_chat_read(uuid, uuid, bigint) to authenticated;

create or replace function public.lign_design_row_visible(p_table text,p_row jsonb,p_depth integer default 0)
returns boolean language plpgsql stable security definer set search_path=''
as $$ declare p uuid;j jsonb;v uuid;has_target boolean:=false;begin
 if auth.uid() is null or p_depth>20 then return false;end if;
 if p_table='notifications' and (p_row->>'recipient_profile_id')::uuid is distinct from auth.uid() then return false;end if;
 -- Chat mentions remain visible only while the recipient can open the chat.
 if p_row->>'event_type'='chat.mentioned' then
   return p_table='notifications' and public.can_open_internal_chat(
     (p_row->>'workspace_id')::uuid,(p_row->>'project_id')::uuid);
 end if;
 p:=public.lign_design_row_project(p_row);if public.lign_design_team(p) then return true;end if;
 if p_table='files' then return public.lign_can_download_file((p_row->>'id')::uuid,(p_row->>'workspace_id')::uuid);end if;
 if p_table='asset_versions' then return public.lign_can_read_design_version((p_row->>'id')::uuid);end if;
 if p_table='design_assets' then return public.lign_can_read_design_asset((p_row->>'id')::uuid);end if;
 if p_table='reviews' then return public.lign_can_read_design_review((p_row->>'id')::uuid);end if;
 if p_table='approval_requests' then return public.lign_can_read_design_approval((p_row->>'id')::uuid);end if;
 if p_table='proposal_revisions' then return public.lign_can_read_proposal_revision((p_row->>'id')::uuid);end if;
 if p_table='proposal_decisions' then return public.lign_can_read_proposal_revision((p_row->>'revision_id')::uuid);end if;
 if p_table='collections' then return exists(select 1 from public.design_assets a where a.collection_id=(p_row->>'id')::uuid and public.lign_can_read_design_asset(a.id));end if;
 if p_table='version_files' then return public.lign_can_read_design_version((p_row->>'asset_version_id')::uuid);end if;
 if p_table='deliverable_submissions' then return (p_row->>'author_id')::uuid=auth.uid() and public.lign_can_submit_deliverables(p);end if;
 if p_table='deliverable_submission_events' then select to_jsonb(s) into j from public.deliverable_submissions s where id=(p_row->>'submission_id')::uuid;return public.lign_design_row_visible('deliverable_submissions',j,p_depth+1);end if;
 if p_table='review_participants' then return public.lign_can_read_design_review((p_row->>'review_id')::uuid);end if;
 if p_table in ('approval_request_approvers','approval_responses') then return public.lign_can_read_design_approval((p_row->>'approval_request_id')::uuid);end if;
 if p_table='comment_edits' then return false;end if;
 -- Internal evidence and working activity are not client publications.
 if p_table in ('releases','release_items','version_requirement_assessments','activity_events','design_version_reviews','design_version_review_events','design_share_events') then return false;end if;
 if p_table='notifications' then
 if p is null then return true;end if;
 if p_row->>'event_type' not in ('review.opened','review.participant_added','review.completed','review.cancelled','approval.sent','approval.responded','approval.approved','approval.rejected','approval.expired','approval.cancelled','version.shared','design.internal_review_requested','design.internal_review_decided') then return false;end if;
 if p is null then return true;end if;
 if p_row->>'subject_kind'='asset_version' then return public.lign_can_read_design_version((p_row->>'subject_id')::uuid);end if;
 if p_row->>'subject_kind'='review' then return public.lign_can_read_design_review((p_row->>'subject_id')::uuid);end if;
 if p_row->>'subject_kind'='approval_request' then return public.lign_can_read_design_approval((p_row->>'subject_id')::uuid);end if;return false;end if;
 if p_table='comments' and p_row->>'deleted_at' is not null then return false;end if;
 if p_table='annotations' and p_row->>'archived_at' is not null then return false;end if;
 if p_table not in ('comments','annotations','changes','decisions') or p_row->>'audience'<>'shared' then return false;end if;
 if p_row->>'parent_comment_id' is not null then select to_jsonb(c) into j from public.comments c where id=(p_row->>'parent_comment_id')::uuid;if not coalesce(public.lign_design_row_visible('comments',j,p_depth+1),false) then return false;end if;end if;
 for v in select value::uuid from jsonb_each_text(p_row) where key in ('target_version_id','asset_version_id','from_version_id','to_version_id','resulting_version_id') and value is not null loop has_target:=true;if not public.lign_can_read_design_version(v) then return false;end if;end loop;
 if p_row->>'target_review_id' is not null then has_target:=true;if not public.lign_can_read_design_review((p_row->>'target_review_id')::uuid) then return false;end if;end if;
 if p_row->>'target_approval_request_id' is not null then has_target:=true;if not public.lign_can_read_design_approval((p_row->>'target_approval_request_id')::uuid) then return false;end if;end if;
 if p_row->>'target_annotation_id' is not null then has_target:=true;select to_jsonb(a) into j from public.annotations a where id=(p_row->>'target_annotation_id')::uuid;if not coalesce(public.lign_design_row_visible('annotations',j,p_depth+1),false) then return false;end if;end if;
 if p_row->>'target_change_id' is not null then has_target:=true;select to_jsonb(a) into j from public.changes a where id=(p_row->>'target_change_id')::uuid;if not coalesce(public.lign_design_row_visible('changes',j,p_depth+1),false) then return false;end if;end if;
 if p_row->>'target_decision_id' is not null then has_target:=true;select to_jsonb(a) into j from public.decisions a where id=(p_row->>'target_decision_id')::uuid;if not coalesce(public.lign_design_row_visible('decisions',j,p_depth+1),false) then return false;end if;end if;
 if p_row->>'target_design_asset_id' is not null then has_target:=true;if not public.lign_can_read_design_asset((p_row->>'target_design_asset_id')::uuid) then return false;end if;end if;
 if p_row->>'target_requirement_id' is not null then has_target:=true;if not public.lign_has_capability(p,(p_row->>'workspace_id')::uuid,'requirement.view') then return false;end if;end if;
 return has_target;
end; $$;
notify pgrst, 'reload schema';
