-- Review evidence is tied to the exact draft version and its supporting context.
create table public.project_brief_lead_reviews (
 project_id uuid not null,workspace_id uuid not null,brief_id uuid not null,edit_version bigint not null,
 reviewed_by uuid not null references public.profiles(id),fingerprint text not null,reviewed_at timestamptz not null default now(),
 primary key(project_id,edit_version,reviewed_by),
 foreign key(brief_id,project_id,workspace_id) references public.project_briefs(id,project_id,workspace_id),
 foreign key(project_id,workspace_id) references public.projects(id,workspace_id)
);
create index project_brief_lead_reviews_brief_idx on public.project_brief_lead_reviews(brief_id,project_id,workspace_id);
create index project_brief_lead_reviews_project_idx on public.project_brief_lead_reviews(project_id,workspace_id);
create index project_brief_lead_reviews_actor_idx on public.project_brief_lead_reviews(reviewed_by);
alter table public.project_brief_lead_reviews enable row level security;
create policy project_brief_lead_reviews_read on public.project_brief_lead_reviews for select to authenticated using(public.lign_has_capability(project_id,workspace_id,'project.view'));
revoke all on public.project_brief_lead_reviews from anon,authenticated;
grant select on public.project_brief_lead_reviews to authenticated;
