create unique index asset_versions_review_identity_key on public.asset_versions(id,design_asset_id,project_id,workspace_id);
create table public.design_feedback_resolutions(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null,project_id uuid not null,design_asset_id uuid not null,
 root_comment_id uuid not null,source_version_id uuid not null,target_version_id uuid not null,created_at timestamptz not null default now(),
 unique(root_comment_id,target_version_id),unique(id,project_id,workspace_id),
 foreign key(design_asset_id,project_id,workspace_id) references public.design_assets(id,project_id,workspace_id),
 foreign key(root_comment_id,workspace_id) references public.comments(id,workspace_id),
 foreign key(source_version_id,design_asset_id,project_id,workspace_id) references public.asset_versions(id,design_asset_id,project_id,workspace_id),
 foreign key(target_version_id,design_asset_id,project_id,workspace_id) references public.asset_versions(id,design_asset_id,project_id,workspace_id)
);
create index design_feedback_resolutions_asset_idx on public.design_feedback_resolutions(design_asset_id,project_id,workspace_id);
create index design_feedback_resolutions_comment_idx on public.design_feedback_resolutions(root_comment_id,workspace_id);
create index design_feedback_resolutions_source_idx on public.design_feedback_resolutions(source_version_id,design_asset_id,project_id,workspace_id);
create index design_feedback_resolutions_target_idx on public.design_feedback_resolutions(target_version_id,design_asset_id,project_id,workspace_id);
create table public.design_feedback_events(
 id uuid primary key default gen_random_uuid(),resolution_id uuid not null,project_id uuid not null,workspace_id uuid not null,
 sequence integer not null check(sequence>0),action text not null check(action in ('addressed','verified','reopened')),note text not null check(length(trim(note)) between 1 and 3000),actor_id uuid not null references public.profiles(id),created_at timestamptz not null default now(),
 unique(resolution_id,sequence),foreign key(resolution_id,project_id,workspace_id) references public.design_feedback_resolutions(id,project_id,workspace_id)
);
create index design_feedback_events_resolution_idx on public.design_feedback_events(resolution_id,project_id,workspace_id);
create index design_feedback_events_actor_idx on public.design_feedback_events(actor_id);
alter table public.design_feedback_resolutions enable row level security;
alter table public.design_feedback_events enable row level security;
revoke all on public.design_feedback_resolutions,public.design_feedback_events from public,anon,authenticated;
grant select on public.design_feedback_resolutions,public.design_feedback_events to authenticated;
