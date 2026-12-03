-- Extend collaboration policies only for the requirement target arm. Existing
-- restrictive audience policies continue to protect internal discussions.
create or replace function public.lign_requirement_comment_scope(p_requirement_id uuid,p_workspace_id uuid,p_parent_id uuid default null)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.requirements r where r.id=p_requirement_id and r.workspace_id=p_workspace_id
 and public.lign_has_capability(r.project_id,r.workspace_id,'requirement.view')
 and public.lign_has_capability(r.project_id,r.workspace_id,'comment.view')
 and (p_parent_id is null or exists(select 1 from public.comments c where c.id=p_parent_id and c.workspace_id=r.workspace_id and c.target_requirement_id=r.id and c.deleted_at is null and public.lign_design_row_visible('comments',to_jsonb(c)))));
$$;
revoke all on function public.lign_requirement_comment_scope(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.lign_requirement_comment_scope(uuid,uuid,uuid) to authenticated,service_role;
create policy requirement_comments_select on public.comments for select to authenticated using(target_requirement_id is not null and public.lign_requirement_comment_scope(target_requirement_id,workspace_id,null));
create policy requirement_comments_insert on public.comments for insert to authenticated with check(
 author_profile_id=auth.uid() and target_requirement_id is not null
 and public.lign_requirement_comment_scope(target_requirement_id,workspace_id,parent_comment_id)
 and exists(select 1 from public.requirements r where r.id=target_requirement_id and r.workspace_id=comments.workspace_id and public.lign_has_capability(r.project_id,r.workspace_id,'comment.create')));
notify pgrst,'reload schema';
