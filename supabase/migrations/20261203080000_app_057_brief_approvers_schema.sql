create unique index project_participants_id_project_key on public.project_participants(id,project_id);
create table public.brief_revision_approvers(
 revision_id uuid not null,project_id uuid not null,participant_id uuid not null,user_id uuid not null references public.profiles(id),name text not null,
 primary key(revision_id,participant_id),unique(revision_id,user_id),
 foreign key(revision_id,project_id) references public.project_brief_revisions(id,project_id),
 foreign key(participant_id,project_id) references public.project_participants(id,project_id));
create index brief_revision_approvers_project_idx on public.brief_revision_approvers(revision_id,project_id);
create index brief_revision_approvers_participant_idx on public.brief_revision_approvers(participant_id,project_id);
create index brief_revision_approvers_user_idx on public.brief_revision_approvers(user_id);
create table public.brief_approver_responses(
 revision_id uuid not null,project_id uuid not null,participant_id uuid not null,actor_id uuid not null references public.profiles(id),
 decision text not null check(decision in ('agreed','changes_requested')),note text not null default '' check(length(note)<=5000),created_at timestamptz not null default now(),
 primary key(revision_id,participant_id),foreign key(revision_id,project_id) references public.project_brief_revisions(id,project_id),
 foreign key(revision_id,participant_id) references public.brief_revision_approvers(revision_id,participant_id));
create index brief_approver_responses_revision_idx on public.brief_approver_responses(revision_id,project_id);
create index brief_approver_responses_actor_idx on public.brief_approver_responses(actor_id);
create table public.brief_item_approver_votes(
 id uuid primary key default gen_random_uuid(),revision_id uuid not null,project_id uuid not null,participant_id uuid not null,item_id text not null,
 sequence integer not null check(sequence>0),actor_id uuid not null references public.profiles(id),decision text not null check(decision in ('agreed','changes_requested')),
 fingerprint text not null,note text not null default '' check(length(note)<=5000),created_at timestamptz not null default now(),
 unique(revision_id,item_id,sequence),foreign key(revision_id,project_id) references public.project_brief_revisions(id,project_id),foreign key(revision_id,participant_id) references public.brief_revision_approvers(revision_id,participant_id));
create index brief_item_approver_votes_revision_idx on public.brief_item_approver_votes(revision_id,project_id);
create index brief_item_approver_votes_person_idx on public.brief_item_approver_votes(revision_id,participant_id);
create index brief_item_approver_votes_actor_idx on public.brief_item_approver_votes(actor_id);
