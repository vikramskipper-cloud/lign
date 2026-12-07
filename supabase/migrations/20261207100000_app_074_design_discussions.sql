-- Design-wide threads use the existing asset comment target. Revision comments
-- and markups continue to follow their existing sharing rules.
create function public.can_read_design_discussion(p_asset_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.design_assets a
    where a.id = p_asset_id
      and public.lign_design_team_for(a.project_id, p_user_id)
      and public.can_use_internal_chat(a.workspace_id, a.project_id, p_user_id)
  );
$$;

create function public.can_open_design_discussion(p_asset_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.can_read_design_discussion(p_asset_id, auth.uid());
$$;

create function public.list_design_discussion_people(p_asset_id uuid)
returns table(id uuid, name text)
language sql stable security definer set search_path = ''
as $$
  select p.id, coalesce(p.display_name, 'Studio member')
  from public.design_assets a
  join public.workspaces w on w.id = a.workspace_id
  join public.organization_members o on o.organization_id = w.organization_id and o.status = 'active'
  join public.profiles p on p.id = o.user_id
  where a.id = p_asset_id
    and public.can_open_design_discussion(a.id)
    and public.can_read_design_discussion(a.id, p.id)
  order by p.display_name, p.id;
$$;

create function public.guard_internal_design_comment()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  parent public.comments%rowtype;
begin
  if tg_op = 'UPDATE' then
    if (old.target_design_asset_id is not null or new.target_design_asset_id is not null)
      and (old.target_design_asset_id is distinct from new.target_design_asset_id
        or old.parent_comment_id is distinct from new.parent_comment_id) then
      raise exception 'The design and parent of a discussion comment cannot be changed.' using errcode = '23514';
    end if;
  end if;
  if new.parent_comment_id is not null then
    select * into parent from public.comments where id = new.parent_comment_id;
    if (new.target_design_asset_id is not null or parent.target_design_asset_id is not null)
      and (new.target_design_asset_id is distinct from parent.target_design_asset_id
        or parent.parent_comment_id is not null
        or (tg_op = 'INSERT' and (parent.deleted_at is not null or parent.resolved_at is not null))) then
      raise exception 'Replies must belong to an open thread on this design.' using errcode = '23514';
    end if;
  end if;
  if new.target_design_asset_id is not null then
    if auth.uid() is not null and not public.can_open_design_discussion(new.target_design_asset_id) then
      raise exception 'Internal design discussion access is required.' using errcode = '42501';
    end if;
    if tg_op = 'INSERT' and exists (
      select 1 from public.design_assets a where a.id = new.target_design_asset_id and a.archived_at is not null
    ) then
      raise exception 'This design is archived.' using errcode = '23514';
    end if;
    new.audience := 'internal';
  end if;
  return new;
end;
$$;

-- Runs after the existing discussion guard, which can inherit a parent's audience.
create trigger vp_internal_design_comment_guard before insert or update on public.comments
for each row execute function public.guard_internal_design_comment();

create function public.create_internal_design_comment(
  p_asset_id uuid, p_body text, p_parent_comment_id uuid default null, p_mentions uuid[] default '{}'
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  asset public.design_assets%rowtype;
  comment_id uuid;
  event_id uuid;
  recipients uuid[];
  actor text;
begin
  select * into asset from public.design_assets where id = p_asset_id;
  if not public.can_open_design_discussion(p_asset_id)
    or not public.lign_has_capability(asset.project_id, asset.workspace_id, 'comment.create') then
    raise exception 'Internal design discussion access is required.' using errcode = '42501';
  end if;
  if nullif(btrim(p_body), '') is null or char_length(btrim(p_body)) > 4000 or cardinality(p_mentions) > 20 then
    raise exception 'Write a comment of up to 4000 characters and select up to 20 mentions.' using errcode = '22023';
  end if;
  if p_parent_comment_id is not null then
    perform 1 from public.comments
    where id = p_parent_comment_id and target_design_asset_id = p_asset_id
    for update;
    if not found then
      raise exception 'Replies must belong to an open thread on this design.' using errcode = '23514';
    end if;
  end if;

  -- Recipients must still have access at send time, even if the picker is stale.
  if exists (
    select 1 from unnest(p_mentions) as mentioned(id)
    where not public.can_read_design_discussion(p_asset_id, mentioned.id)
  ) then
    raise exception 'One or more mentions are outside this design discussion.' using errcode = '42501';
  end if;
  select array(
    select p.id from public.profiles p
    where p.id = any(p_mentions) and p.id <> caller
      and strpos(p_body, '@' || coalesce(p.display_name, 'Studio member')) > 0
  ) into recipients;

  insert into public.comments(workspace_id, author_profile_id, target_design_asset_id, parent_comment_id, body, audience)
  values (asset.workspace_id, caller, p_asset_id, p_parent_comment_id, btrim(p_body), 'internal')
  returning id into comment_id;

  if cardinality(recipients) > 0 then
    select coalesce(display_name, 'Studio member') into actor from public.profiles where id = caller;
    insert into public.activity_events(workspace_id, project_id, event_type, actor_profile_id, actor_kind, subject_kind, subject_id)
    values (asset.workspace_id, asset.project_id, 'design.discussion_mentioned', caller, 'user', 'comment', comment_id)
    returning id into event_id;

    insert into public.notifications(workspace_id, project_id, recipient_profile_id, source_event_id,
      event_type, notification_type, category, subject_kind, subject_id, subject_label, actor_profile_id, payload)
    select asset.workspace_id, asset.project_id, recipient.id, event_id,
      'design.discussion_mentioned', 'design.discussion_mentioned', 'mentions', 'comment', comment_id, asset.name, caller,
      jsonb_build_object('actor_display_name', actor, 'deep_link', jsonb_build_object('kind', 'comment', 'id', comment_id))
    from unnest(recipients) as recipient(id);
  end if;
  return comment_id;
end;
$$;

revoke all on function public.can_read_design_discussion(uuid, uuid), public.can_open_design_discussion(uuid),
  public.list_design_discussion_people(uuid), public.guard_internal_design_comment(),
  public.create_internal_design_comment(uuid, text, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.can_open_design_discussion(uuid), public.list_design_discussion_people(uuid),
  public.create_internal_design_comment(uuid, text, uuid, uuid[]) to authenticated;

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
 -- Evaluate asset discussions before the broader design-team and shared-version paths.
 if p_table='comments' and p_row->>'target_design_asset_id' is not null then
   return public.can_open_design_discussion((p_row->>'target_design_asset_id')::uuid);
 end if;
 if p_table='comment_edits' or p_row->>'event_type'='design.discussion_mentioned' then
   select to_jsonb(c) into j from public.comments c
   where c.id=coalesce((p_row->>'comment_id')::uuid,(p_row->>'subject_id')::uuid);
   if p_row->>'event_type'='design.discussion_mentioned' then
     return p_table='notifications' and j->>'deleted_at' is null
       and public.can_open_design_discussion((j->>'target_design_asset_id')::uuid);
   end if;
   if j->>'target_design_asset_id' is not null then
     return public.can_open_design_discussion((j->>'target_design_asset_id')::uuid);
   end if;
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
