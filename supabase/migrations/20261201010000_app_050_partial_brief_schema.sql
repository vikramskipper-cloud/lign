-- Item decisions remain separate from whole-brief acceptance.
create unique index project_brief_decisions_id_project_key on public.project_brief_decisions(id,project_id);
create table public.brief_item_decisions (
 id uuid primary key default gen_random_uuid(),project_id uuid not null,revision_id uuid not null,item_id text not null,
 sequence integer not null check(sequence>0),decision text not null check(decision in ('agreed','changes_requested')),
 fingerprint text not null,note text not null default '' check(length(note)<=5000),
 actor_id uuid not null references public.profiles(id),recorded_by uuid not null references public.profiles(id),
 origin text not null check(origin in ('client','carry','whole')),carried_from uuid,source_whole_decision_id uuid,
 decided_at timestamptz not null default now(),created_at timestamptz not null default now(),
 unique(id,project_id),unique(revision_id,item_id,sequence),
 foreign key(revision_id,project_id) references public.project_brief_revisions(id,project_id),
 foreign key(carried_from,project_id) references public.brief_item_decisions(id,project_id),
 foreign key(source_whole_decision_id,project_id) references public.project_brief_decisions(id,project_id)
);
create index brief_item_decisions_project_idx on public.brief_item_decisions(project_id,revision_id,item_id);
create index brief_item_decisions_actor_idx on public.brief_item_decisions(actor_id);
create index brief_item_decisions_recorder_idx on public.brief_item_decisions(recorded_by);
create index brief_item_decisions_carry_idx on public.brief_item_decisions(carried_from,project_id);
create index brief_item_decisions_whole_idx on public.brief_item_decisions(source_whole_decision_id,project_id);
create table public.brief_item_activation_evidence (
 revision_id uuid not null,item_id text not null,project_id uuid not null,requirement_id uuid not null,decision_id uuid not null,
 fingerprint text not null,review_note text not null default '' check(length(review_note)<=3000),activated_by uuid not null references public.profiles(id),created_at timestamptz not null default now(),
 primary key(revision_id,item_id),foreign key(revision_id,project_id) references public.project_brief_revisions(id,project_id),
 foreign key(requirement_id,project_id) references public.requirements(id,project_id),
 foreign key(decision_id,project_id) references public.brief_item_decisions(id,project_id)
);
create index brief_item_activation_project_idx on public.brief_item_activation_evidence(project_id,revision_id);
create index brief_item_activation_requirement_idx on public.brief_item_activation_evidence(requirement_id,project_id);
create index brief_item_activation_decision_idx on public.brief_item_activation_evidence(decision_id,project_id);
create index brief_item_activation_actor_idx on public.brief_item_activation_evidence(activated_by);
alter table public.brief_item_decisions enable row level security;
alter table public.brief_item_activation_evidence enable row level security;
create policy brief_item_decisions_read on public.brief_item_decisions for select to authenticated using(exists(select 1 from public.projects p where p.id=project_id and public.lign_has_capability(p.id,p.workspace_id,'project.view')));
create policy brief_item_activation_read on public.brief_item_activation_evidence for select to authenticated using(exists(select 1 from public.projects p where p.id=project_id and public.lign_has_capability(p.id,p.workspace_id,'requirement.view')));
revoke all on public.brief_item_decisions,public.brief_item_activation_evidence from public,anon,authenticated;
grant select on public.brief_item_decisions,public.brief_item_activation_evidence to authenticated;
