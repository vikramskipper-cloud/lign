-- A delivery recipient gets the issued package's files, without a design share.
create table public.final_delivery_recipients (
  release_id uuid not null references public.releases(id) on delete cascade,
  participant_id uuid not null references public.project_participants(id) on delete cascade,
  primary key (release_id, participant_id)
);
alter table public.final_delivery_recipients enable row level security;
revoke all on public.final_delivery_recipients from public, anon, authenticated;

create function public.can_manage_final_delivery_recipients(p_release_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.releases r
    join public.projects p on p.id = r.project_id
    where r.id = p_release_id and r.status = 'released' and r.release_type = 'final'
      and p.archived_at is null and p.status <> 'archived'
      and public.lign_design_team(p.id) and public.lign_manage_project_brief(p.id)
  );
$$;

create function public.get_final_delivery_recipients(p_release_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  project uuid;
begin
  if not public.can_manage_final_delivery_recipients(p_release_id) then
    raise exception 'Project leadership can share issued final packages.' using errcode = '42501';
  end if;
  select project_id into project from public.releases where id = p_release_id;
  return jsonb_build_object(
    'selected', array(select participant_id from public.final_delivery_recipients
      where release_id = p_release_id order by participant_id),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pp.id, 'name', coalesce(profile.display_name, sh.display_name, sh.email::text, profile.email::text),
        'role', pp.role
      ) order by coalesce(profile.display_name, sh.display_name, sh.email::text, profile.email::text), pp.id)
      from public.project_participants pp
      left join public.stakeholders sh on sh.id = pp.stakeholder_id
      join public.profiles profile on profile.id = public.lign_design_participant_user(pp.id, project)
      where pp.project_id = project
    ), '[]'::jsonb)
  );
end;
$$;

create function public.set_final_delivery_recipients(p_release_id uuid, p_participant_ids uuid[], p_expected_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  project uuid;
  wanted uuid[];
begin
  if not public.can_manage_final_delivery_recipients(p_release_id) then
    raise exception 'Project leadership can share issued final packages.' using errcode = '42501';
  end if;
  select project_id into project from public.releases where id = p_release_id for update;
  if not public.can_manage_final_delivery_recipients(p_release_id) then
    raise exception 'Project leadership can share issued final packages.' using errcode = '42501';
  end if;
  if array(select participant_id from public.final_delivery_recipients
      where release_id = p_release_id order by participant_id)
    is distinct from array(select distinct id from unnest(p_expected_ids) id order by id) then
    raise exception 'Recipients changed. Reopen sharing and try again.' using errcode = 'PT409';
  end if;
  wanted := array(select distinct id from unnest(p_participant_ids) id order by id);
  if exists (select 1 from unnest(wanted) id where public.lign_design_participant_user(id, project) is null) then
    raise exception 'Choose active people on this project.' using errcode = '23514';
  end if;

  delete from public.final_delivery_recipients
    where release_id = p_release_id and not (participant_id = any(wanted));
  insert into public.final_delivery_recipients(release_id, participant_id)
    select p_release_id, id from unnest(wanted) id on conflict do nothing;
end;
$$;

create function public.can_read_shared_final_delivery(p_release_id uuid, p_project_id uuid, p_workspace_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null
    and public.lign_has_capability(p_project_id, p_workspace_id, 'release.view')
    and exists (
      select 1 from public.final_delivery_recipients recipient where recipient.release_id = p_release_id
        and public.lign_design_participant_user(recipient.participant_id, p_project_id) = auth.uid()
    );
$$;

create function public.can_download_shared_final_delivery_object(p_object_name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.files f
    join public.version_files vf on vf.file_id = f.id
    join public.release_items item on item.version_id = vf.asset_version_id
    join public.releases r on r.id = item.release_id
    where f.storage_ref = p_object_name and f.status <> 'purged' and vf.role in ('primary', 'spec', 'export')
      and r.status = 'released' and r.release_type = 'final'
      and public.can_read_shared_final_delivery(r.id, r.project_id, r.workspace_id)
  );
$$;

create policy shared_final_delivery_download on storage.objects
for select to authenticated
using (bucket_id = 'lign-files' and public.can_download_shared_final_delivery_object(name));

create function public.get_shared_final_delivery(p_project_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'name', r.name, 'code', r.code, 'issuedAt', r.released_at,
    'drawings', (select coalesce(jsonb_agg(jsonb_build_object(
      'versionId', v.id, 'sequence', v.sequence,
      'name', coalesce(snapshot.item->>'design_asset_name', asset.name),
      'files', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', vf.id, 'name', vf.display_name, 'storageRef', f.storage_ref, 'mimeType', f.mime_type
      ) order by vf.sort_order, vf.id), '[]'::jsonb)
      from public.version_files vf join public.files f on f.id = vf.file_id
      where vf.asset_version_id = v.id and f.status <> 'purged' and vf.role in ('primary', 'spec', 'export'))
    ) order by item.sort_order), '[]'::jsonb)
    from public.release_items item
    join public.asset_versions v on v.id = item.version_id
    join public.design_assets asset on asset.id = item.design_asset_id
    left join lateral (
      select s from jsonb_array_elements(coalesce(r.evidence_snapshot->'items', '[]'::jsonb)) s
      where s->>'release_item_id' = item.id::text limit 1
    ) snapshot(item) on true
    where item.release_id = r.id)
  ) order by r.released_at desc, r.id), '[]'::jsonb)
  from public.releases r
  where r.project_id = p_project_id and r.status = 'released' and r.release_type = 'final'
    and public.can_read_shared_final_delivery(r.id, r.project_id, r.workspace_id);
$$;

revoke all on function public.can_manage_final_delivery_recipients(uuid),
  public.get_final_delivery_recipients(uuid), public.set_final_delivery_recipients(uuid, uuid[], uuid[]),
  public.can_read_shared_final_delivery(uuid, uuid, uuid), public.can_download_shared_final_delivery_object(text),
  public.get_shared_final_delivery(uuid) from public, anon, authenticated;
grant execute on function public.get_final_delivery_recipients(uuid),
  public.set_final_delivery_recipients(uuid, uuid[], uuid[]),
  public.can_download_shared_final_delivery_object(text), public.get_shared_final_delivery(uuid) to authenticated;

notify pgrst, 'reload schema';
