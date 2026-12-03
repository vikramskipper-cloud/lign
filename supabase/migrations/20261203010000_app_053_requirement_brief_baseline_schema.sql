-- APP 053: canonical requirement sources and immutable client-agreement evidence.
-- Sources describe draft inclusion; they never imply client acceptance.
create table public.requirement_brief_sources (
 requirement_id uuid primary key,project_id uuid not null,workspace_id uuid not null,
 item_id text not null check(length(item_id) between 1 and 100),
 included_by uuid references public.profiles(id),included_at timestamptz not null default now(),
 unique(project_id,item_id),
 foreign key(requirement_id,project_id) references public.requirements(id,project_id),
 foreign key(project_id,workspace_id) references public.projects(id,workspace_id)
);
create index requirement_brief_sources_requirement_idx on public.requirement_brief_sources(requirement_id,project_id);
create index requirement_brief_sources_project_idx on public.requirement_brief_sources(project_id,workspace_id);
create index requirement_brief_sources_actor_idx on public.requirement_brief_sources(included_by);
create table public.requirement_brief_baselines (
 revision_id uuid not null,item_id text not null,project_id uuid not null,workspace_id uuid not null,
 requirement_id uuid not null,approved_item jsonb not null,source_content jsonb not null,
 applied_content jsonb,applied_by uuid references public.profiles(id),applied_at timestamptz,
 primary key(revision_id,item_id),
 foreign key(revision_id,project_id) references public.project_brief_revisions(id,project_id),
 foreign key(requirement_id,project_id) references public.requirements(id,project_id),
 foreign key(project_id,workspace_id) references public.projects(id,workspace_id)
);
create index requirement_brief_baselines_revision_project_idx on public.requirement_brief_baselines(revision_id,project_id);
create index requirement_brief_baselines_requirement_idx on public.requirement_brief_baselines(requirement_id,project_id);
create index requirement_brief_baselines_project_idx on public.requirement_brief_baselines(project_id,workspace_id);
create index requirement_brief_baselines_actor_idx on public.requirement_brief_baselines(applied_by);
alter table public.requirement_brief_sources enable row level security;
alter table public.requirement_brief_baselines enable row level security;
create policy requirement_brief_sources_read on public.requirement_brief_sources for select to authenticated using(public.lign_has_capability(project_id,workspace_id,'requirement.view'));
create policy requirement_brief_baselines_read on public.requirement_brief_baselines for select to authenticated using(public.lign_has_capability(project_id,workspace_id,'requirement.view'));
revoke all on public.requirement_brief_sources,public.requirement_brief_baselines from anon,authenticated;
grant select on public.requirement_brief_sources,public.requirement_brief_baselines to authenticated;
