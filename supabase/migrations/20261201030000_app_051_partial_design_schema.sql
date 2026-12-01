alter table public.design_assets add column scope_proposal_revision_id uuid, add column accepted_requirement_ids uuid[] not null default '{}';
alter table public.design_assets add constraint design_assets_partial_scope_fk foreign key(scope_proposal_revision_id,project_id) references public.proposal_revisions(id,project_id), add constraint design_assets_partial_scope_limit check(cardinality(accepted_requirement_ids)<=100);
create index design_assets_scope_proposal_idx on public.design_assets(scope_proposal_revision_id,project_id);
