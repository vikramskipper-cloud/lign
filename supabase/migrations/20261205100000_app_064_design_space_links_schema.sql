create table public.design_asset_areas (
  design_asset_id uuid not null,
  area_id uuid not null,
  project_id uuid not null,
  workspace_id uuid not null,
  primary key (design_asset_id, area_id),
  foreign key (design_asset_id, project_id, workspace_id)
    references public.design_assets(id, project_id, workspace_id) on delete cascade,
  foreign key (area_id, project_id, workspace_id)
    references public.project_areas(id, project_id, workspace_id) on delete cascade
);
create index design_asset_areas_asset_scope_idx on public.design_asset_areas(design_asset_id, project_id, workspace_id);
create index design_asset_areas_area_scope_idx on public.design_asset_areas(area_id, project_id, workspace_id);

-- Keep the inputs and evidence for a check even when the working requirement changes.
create table public.design_requirement_check_evidence (
  id bigint generated always as identity primary key,
  assessment_id uuid not null references public.version_requirement_assessments(id) on delete cascade,
  context jsonb not null,
  status text not null check (status in ('satisfied','partial','not_satisfied','not_applicable')),
  note text,
  annotation_id uuid references public.annotations(id) on delete set null,
  assessed_at timestamptz not null,
  assessed_by uuid references public.profiles(id) on delete set null
);
create index design_check_evidence_assessment_idx on public.design_requirement_check_evidence(assessment_id, id desc);
create index design_check_evidence_annotation_idx on public.design_requirement_check_evidence(annotation_id);
create index design_check_evidence_assessor_idx on public.design_requirement_check_evidence(assessed_by);

alter table public.design_asset_areas enable row level security;
alter table public.design_requirement_check_evidence enable row level security;
revoke all on public.design_asset_areas, public.design_requirement_check_evidence from public, anon, authenticated;
