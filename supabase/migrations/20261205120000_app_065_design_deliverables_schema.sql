create table public.planned_design_deliverables (
  id uuid not null,
  project_id uuid not null,
  workspace_id uuid not null,
  accepted_revision_id uuid not null,
  scope jsonb not null,
  scope_updated_at timestamptz not null default now(),
  removed_at timestamptz,
  owner_participant_id uuid,
  due_on date,
  progress text not null default 'planned' check (progress in ('planned','in_progress','blocked')),
  blocked_reason text not null default '' check (length(blocked_reason) <= 2000),
  edit_version bigint not null default 1,
  primary key (id, project_id, workspace_id),
  foreign key (project_id, workspace_id) references public.projects(id, workspace_id),
  foreign key (accepted_revision_id, project_id) references public.proposal_revisions(id, project_id),
  foreign key (owner_participant_id, project_id, workspace_id) references public.project_participants(id, project_id, workspace_id)
);
create index planned_deliverables_project_idx on public.planned_design_deliverables(project_id, workspace_id);
create index planned_deliverables_revision_idx on public.planned_design_deliverables(accepted_revision_id, project_id);
create index planned_deliverables_owner_idx on public.planned_design_deliverables(owner_participant_id, project_id, workspace_id);

create table public.planned_deliverable_designs (
  deliverable_id uuid not null,
  design_asset_id uuid not null,
  project_id uuid not null,
  workspace_id uuid not null,
  linked_at timestamptz not null default now(),
  primary key (deliverable_id, design_asset_id, project_id, workspace_id),
  foreign key (deliverable_id, project_id, workspace_id)
    references public.planned_design_deliverables(id, project_id, workspace_id),
  foreign key (design_asset_id, project_id, workspace_id)
    references public.design_assets(id, project_id, workspace_id) on delete cascade
);
create index planned_designs_deliverable_idx on public.planned_deliverable_designs(deliverable_id, project_id, workspace_id);
create index planned_designs_asset_idx on public.planned_deliverable_designs(design_asset_id, project_id, workspace_id);

create table public.design_signoff_packages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  workspace_id uuid not null,
  title text not null check (length(title) between 1 and 200),
  approver_id uuid not null,
  approver_user_id uuid not null references public.profiles(id),
  sent_by uuid not null references public.profiles(id),
  sent_at timestamptz not null default now(),
  snapshot jsonb not null,
  unique (id, workspace_id),
  foreign key (project_id, workspace_id) references public.projects(id, workspace_id),
  foreign key (approver_id, project_id, workspace_id) references public.project_participants(id, project_id, workspace_id)
);
create index design_packages_project_idx on public.design_signoff_packages(project_id, workspace_id, sent_at desc);
create index design_packages_approver_idx on public.design_signoff_packages(approver_id, project_id, workspace_id);
create index design_packages_user_idx on public.design_signoff_packages(approver_user_id);
create index design_packages_sender_idx on public.design_signoff_packages(sent_by);

create table public.design_signoff_package_requests (
  approval_id uuid primary key,
  package_id uuid not null,
  workspace_id uuid not null,
  foreign key (approval_id, workspace_id) references public.approval_requests(id, workspace_id),
  foreign key (package_id, workspace_id) references public.design_signoff_packages(id, workspace_id)
);
create index design_package_requests_package_idx on public.design_signoff_package_requests(package_id, workspace_id);

create table public.design_signoff_package_decisions (
  package_id uuid primary key references public.design_signoff_packages(id),
  actor_id uuid not null references public.profiles(id),
  decision text not null check (decision in ('approved','rejected','cancelled')),
  note text not null check (length(note) between 3 and 2000),
  decided_at timestamptz not null default now()
);
create index design_package_decision_actor_idx on public.design_signoff_package_decisions(actor_id);

alter table public.planned_design_deliverables enable row level security;
alter table public.planned_deliverable_designs enable row level security;
alter table public.design_signoff_packages enable row level security;
alter table public.design_signoff_package_requests enable row level security;
alter table public.design_signoff_package_decisions enable row level security;
revoke all on public.planned_design_deliverables, public.planned_deliverable_designs, public.design_signoff_packages,
  public.design_signoff_package_requests, public.design_signoff_package_decisions from public, anon, authenticated;
