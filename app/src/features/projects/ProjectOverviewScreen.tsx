import { useCrmModule } from '@/features/crm/module'
import { enquiryName } from '@/features/crm/enquiryPresentation'
import { useConvertedEnquiry, useProjectClient } from '@/features/crm/queries'
import { profileInitials } from '@/lib/profileInitials'
import { Link } from 'react-router'
import { Check, Clock3, Minus } from 'lucide-react'
import { useProjectBrief } from '@/features/briefs/queries'
import { useProposal } from '@/features/planning/queries'
import { useProjectAccess } from '@/features/access/queries'
import { relative, absolute, projectDate } from '@/lib/formatDate'
import { useProjectPage } from './projectPageContext'
import {
  uniqueProjectActions,
  taskPresentation,
  taskTitle,
  nextMilestones,
  isProjectDelivered,
} from './projectOverviewModel'
import { ProjectActivity } from './ProjectActivity'
export const ProjectOverviewHandle = { crumb: 'Overview' }
const shortDate = (at: string) =>
  new Date(at).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
const waiting = (at: string) => 'Waiting ' + relative(at).replace(/ ago$/, '')
const old = (at: string) => Date.now() - new Date(at).getTime() > 7 * 86400000
interface SignOff {
  label: string
  state: 'approved' | 'pending' | 'empty' | 'partial'
  text: string
  to: string
  detail?: string
}
export function ProjectOverviewScreen() {
  const context = useProjectPage(),
    {
      project: p,
      workspace,
      summary,
      milestones,
      journey,
      caps,
      openEdit,
      openInvite,
      canInvite,
    } = context,
    data = summary.data,
    base = `/workspace/${p.workspace_id}/project/${p.id}/`
  const crm = useCrmModule(data?.internal ? workspace?.organization_id ?? undefined : undefined)
  const client = useProjectClient(crm.data?.allowed ? p.id : undefined)
  const enquiry = useConvertedEnquiry(p.id, crm.data?.allowed === true)
  const brief = useProjectBrief(p.id),
    proposal = useProposal(p.id),
    roster = useProjectAccess(p.id)
  if (summary.isLoading)
    return (
      <div className="project-overview">
        <p className="project-card project-muted" role="status">
          Loading the next step…
        </p>
      </div>
    )
  if (summary.isError || !data)
    return (
      <div className="project-overview">
        <div className="project-card" role="alert">
          <p>Could not load the project overview.</p>
          <button
            className="project-text"
            onClick={() => void summary.refetch()}
          >
            Retry
          </button>
        </div>
      </div>
    )
  const actions = uniqueProjectActions(data.actions),
    next = actions[0],
    presentation = next ? taskPresentation(next) : null,
    after = actions.slice(1),
    evidence = milestones.data
  const then = nextMilestones(journey, Boolean(evidence?.designApproved)),
    delivered = isProjectDelivered(p.status, evidence)
  const fallback = delivered
    ? {
        title: 'Review delivered work',
        outcome:
          'The recorded delivery is available alongside its decisions and project history.',
        button: 'View delivery',
        to: base + 'delivery',
      }
    : !data.internal
      ? {
          title: 'Review your shared work',
          outcome:
            'Open the work shared with you and respond to any assigned decisions.',
          button: data.shared.length ? 'View shared design' : 'Open brief',
          to: data.shared[0]?.to ?? base + 'brief',
        }
      : !journey?.briefReady
        ? {
            title: 'Write the brief',
            outcome:
              'Capture requirements and references, then send the brief to the client to agree.',
            button: 'Open brief',
            to: base + 'brief',
          }
        : !journey.designReady
          ? {
              title: 'Prepare the proposal',
              outcome:
                'Turn the agreed scope into a proposal for internal review and client acceptance.',
              button: 'Open proposal',
              to: base + 'proposal',
            }
          : evidence?.mode === 'unplanned'
            ? {
                title: 'Agree the deliverables',
                outcome: 'Add the required deliverables to the proposal and get the scope accepted.',
                button: 'Open proposal',
                to: base + 'proposal',
              }
            : evidence?.designApproved
            ? {
                title: 'Prepare delivery',
                outcome:
                  'Assemble the approved designs into the final delivery package.',
                button: 'Open delivery',
                to: base + 'delivery',
              }
            : {
                title: 'Continue the design',
                outcome:
                  'Develop the accepted scope and submit design versions for review and client approval.',
                button: 'Open design',
                to: base + 'designs',
              }
  const acceptedBrief =
      brief.data?.revisions.find(
        (r) => r.id === data.accepted.briefRevision?.id,
      ) ?? brief.data?.revisions.find((r) => r.decision?.decision === 'agreed'),
    briefCurrent = brief.data?.revisions.find(
      (r) => r.id === brief.data?.brief?.current_revision_id,
    ),
    briefApprover = brief.data?.approvers.find(
      (a) =>
        a.id ===
        (briefCurrent?.respondent_participant_id ??
          brief.data?.brief?.respondent_participant_id),
    )?.name
  const acceptedProposal =
      proposal.data?.revisions.find(
        (r) => r.id === data.accepted.proposalRevision?.id,
      ) ??
      proposal.data?.revisions.find((r) => r.decision?.decision === 'accepted'),
    proposalApprover = proposal.data?.approvers.find(
      (a) => a.id === proposal.data?.working?.respondent_id,
    )?.name
  const design = evidence?.designDecision,
    detail = evidence?.approvalDetail,
    planTally = evidence?.planTally,
    approvedNames = [
      ...new Set(
        detail?.slots
          .filter((s) => s.response?.decision === 'approved')
          .map((s) => s.display_name)
          .filter(Boolean),
      ),
    ].join(', '),
    waitingNames = [
      ...new Set(
        detail?.slots
          .filter((s) => !s.response && s.removed_at === null)
          .map((s) => s.display_name)
          .filter(Boolean),
      ),
    ].join(', ')
  const signoffs: SignOff[] = [
    {
      label: 'Brief',
      state: data.accepted.brief
        ? 'approved'
        : journey?.briefReady
          ? 'partial'
          : brief.data?.brief?.status === 'awaiting_agreement'
            ? 'pending'
            : 'empty',
      text: data.accepted.brief
        ? acceptedBrief?.decision
          ? `Approved by ${acceptedBrief.decision.actorName} · ${shortDate(acceptedBrief.decision.created_at)}`
          : 'Agreed brief recorded'
        : journey?.briefReady
          ? 'Partially agreed · activated scope'
          : brief.data?.brief?.status === 'awaiting_agreement'
            ? `Waiting on ${briefApprover ?? 'the assigned client'}${brief.data.brief.updated_at ? ' · ' + relative(brief.data.brief.updated_at).replace(/ ago$/, '') : ''}`
            : brief.data?.brief?.status === 'submitted'
              ? 'Awaiting internal review'
              : 'Not sent yet',
      to:
        base +
        'brief' +
        (data.accepted.briefRevision
          ? '?step=agreement&revision=' + data.accepted.briefRevision.id
          : ''),
    },
    {
      label: 'Proposal',
      state: data.accepted.proposal
        ? 'approved'
        : proposal.data?.status === 'awaiting_acceptance'
          ? 'pending'
          : 'empty',
      text: data.accepted.proposal
        ? acceptedProposal?.decision
          ? `Approved by ${acceptedProposal.decision.name} · ${shortDate(acceptedProposal.decision.created_at)}`
          : 'Accepted proposal recorded'
        : proposal.data?.status === 'awaiting_acceptance'
          ? `Waiting on ${proposalApprover ?? 'the assigned client'}${proposal.data.revisions.find((r) => r.id === proposal.data?.currentRevisionId)?.createdAt ? ' · ' + relative(proposal.data.revisions.find((r) => r.id === proposal.data?.currentRevisionId)!.createdAt).replace(/ ago$/, '') : ''}`
          : proposal.data?.status === 'submitted'
            ? 'Awaiting internal review'
            : 'Not sent yet',
      to:
        base +
        'proposal' +
        (data.accepted.proposalRevision
          ? '?revision=' + data.accepted.proposalRevision.id
          : ''),
    },
    {
      label: 'Design',
      state: evidence?.designApproved
        ? 'approved'
        : planTally
          ? planTally.waiting > 0
            ? 'pending'
            : 'empty'
          : design && ['pending', 'in_progress'].includes(design.out_status)
            ? 'pending'
            : 'empty',
      text: milestones.isError
        ? 'Decision details unavailable'
        : planTally
          ? `${planTally.signedOff} of ${planTally.total} agreed deliverables signed off`
          : evidence?.designApproved
            ? approvedNames
              ? `Approved by ${approvedNames}${design?.out_outcome_at ? ' · ' + shortDate(design.out_outcome_at) : ''}`
              : 'Approved versions recorded'
            : design?.out_status === 'approved'
              ? evidence?.missingCurrentCount
                ? 'Client approval recorded. Select a current version to complete design sign-off.'
                : 'Some current versions approved'
              : design && ['pending', 'in_progress'].includes(design.out_status)
                ? `Waiting on ${waitingNames || 'assigned approvers'} · ${relative(design.out_sent_at ?? design.out_created_at).replace(/ ago$/, '')}`
                : design?.out_status === 'rejected'
                  ? 'Changes requested'
                  : 'Not sent yet',
      detail: planTally
        ? `${planTally.missing} not added · ${planTally.waiting} waiting for client`
        : evidence?.versionCount
          ? `${evidence.versionCount} ${evidence.scope === 'current' ? 'current' : 'shared'} version${evidence.versionCount === 1 ? '' : 's'}`
          : undefined,
      to: planTally
        ? base + 'design-plan'
        : design?.out_status === 'approved' && evidence?.missingCurrentCount
          ? `${base}asset/${design.out_design_asset_id}/v/${design.out_version_id}?tab=approvals`
          : base + 'designs',
    },
  ]
  const approvers = roster.data?.filter((person) => person.role === 'approver') ?? [],
    clientApprovers = approvers.filter((person) => person.kind === 'stakeholder'),
    contactEmail = data.internal ? clientApprovers[0]?.email : undefined,
    contactName = clientApprovers[0]?.displayName ?? contactEmail,
    leads = roster.data?.filter((person) => person.role === 'lead') ?? []
  return (
    <div className="project-overview">
      <div className="project-overview-columns">
        <div className="project-main-column">
          <section className="project-card project-next" aria-label="Next step">
            <p className="project-next-eyebrow">
              {next
                ? next.canAct
                  ? 'NEXT STEP · YOU'
                  : 'NEXT STEP · WAITING ON ' + next.responsible
                : data.internal
                  ? 'NEXT STEP · YOU'
                  : 'NEXT STEP'}
            </p>
            <h2>{next ? taskTitle(next) : fallback.title}</h2>
            <p className="project-muted">
              {presentation?.outcome ?? fallback.outcome}
            </p>
            <div className="project-next-action">
              <Link className="project-primary" to={next?.to ?? fallback.to}>
                {presentation?.button ?? fallback.button}
              </Link>
              {next && (
                <span
                  className={
                    old(next.since) ? 'project-waiting' : 'project-muted'
                  }
                  title={absolute(next.since)}
                >
                  {waiting(next.since)}
                </span>
              )}
            </div>
            <footer>
              Then: {then[0]} <span aria-hidden="true">→</span> {then[1]}
            </footer>
            {after.length > 0 && (
              <div className="project-also-open">
                <h3>Also open ({after.length})</h3>
                <ul>
                  {after.map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>{taskTitle(item)}</strong>
                        <p>
                          {item.responsible} ·{' '}
                          <span
                            className={old(item.since) ? 'project-waiting' : ''}
                          >
                            {waiting(item.since)}
                          </span>
                        </p>
                      </div>
                      <Link className="project-text" to={item.to}>
                        {taskPresentation(item).button} →
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
          <section className="project-card" aria-label="Sign-offs">
            <div className="project-card-heading">
              <h2>Sign-offs</h2>
              <span>
                {signoffs.filter((s) => s.state === 'approved').length} of 3
                approved
              </span>
            </div>
            <ul className="project-signoffs">
              {signoffs.map((signoff) => (
                <li key={signoff.label}>
                  <Link to={signoff.to}>
                    <span
                      className={'project-signoff-icon is-' + signoff.state}
                      aria-hidden="true"
                    >
                      {signoff.state === 'approved' ? (
                        <Check size={16} />
                      ) : signoff.state === 'pending' ||
                        signoff.state === 'partial' ? (
                        <Clock3 size={16} />
                      ) : (
                        <Minus size={15} />
                      )}
                    </span>
                    <span>
                      <strong>{signoff.label}</strong>
                      <small>{signoff.text}</small>
                      {signoff.detail && <small>{signoff.detail}</small>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {milestones.isError && (
              <button
                className="project-text"
                onClick={() => void milestones.refetch()}
              >
                Retry design decisions
              </button>
            )}
          </section>
          <ProjectActivity
            events={data.activity}
            projectId={p.id}
            enquiryTitle={enquiry.data ? enquiryName(enquiry.data) : undefined}
            base={base}
          />
        </div>
        <aside className="project-side-column">
          <section className="project-card" aria-label="Project people">
            <div className="project-card-heading">
              <h2>People</h2>
              <Link className="project-text" to={base + 'people'}>
                Manage
              </Link>
            </div>
            <ul className="project-people-list">
              {leads.length ? (
                leads.map((person) => (
                  <Person
                    key={person.id}
                    name={person.displayName}
                    label="Lead"
                  />
                ))
              ) : (
                <Person name={data.lead} label="Lead" />
              )}
              {data.internal && client.data && <p><Link className="project-text"
                to={`/crm/clients/${client.data.id}?org=${client.data.organization_id}`}>Client: {client.data.name}</Link></p>}
              {data.internal && contactName && (
                <Person
                  name={contactName}
                  label={
                    'Client' +
                    (clientApprovers.some((a) => a.email === contactEmail)
                      ? ' · Approver'
                      : '')
                  }
                />
              )}
              {approvers
                .filter(
                  (person) =>
                    person.email !== contactEmail &&
                    !leads.some((lead) => lead.id === person.id),
                )
                .map((person) => (
                  <Person
                    key={person.id}
                    name={person.displayName}
                    label={
                      'Approver' +
                      (person.pending ? ' · Invitation pending' : '')
                    }
                  />
                ))}
            </ul>
            {roster.isError && (
              <p className="project-muted">
                People unavailable.{' '}
                <button
                  className="project-text"
                  onClick={() => void roster.refetch()}
                >
                  Retry
                </button>
              </p>
            )}
            {data.internal &&
              !roster.isLoading &&
              !roster.isError &&
              !clientApprovers.length && (
                <div className="project-client-callout">
                  <p>
                    No client approver yet. Invite one so they can agree the
                    brief.
                  </p>
                  {canInvite && (
                    <button className="project-text" onClick={openInvite}>
                      Invite one
                    </button>
                  )}
                </div>
              )}
          </section>
          <section className="project-card" aria-label="Project details">
            <h2>Details</h2>
            <dl className="project-details">
              <div>
                <dt>Workspace</dt>
                <dd>{workspace?.name ?? '—'}</dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd title={absolute(p.created_at)}>
                  {p.regional_defaults ? projectDate(p.created_at, p.regional_defaults) : shortDate(p.created_at)}
                </dd>
              </div>
              <div>
                <dt>Last update</dt>
                <dd title={absolute(p.updated_at)}>{relative(p.updated_at)}</dd>
              </div>
            </dl>
            {caps['project.edit'] && (
              <button className="project-text" onClick={openEdit}>
                Edit details
              </button>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}
function Person({ name, label }: { name: string; label: string }) {
  return (
    <li>
      <span className="project-person-avatar" aria-hidden="true">
        {profileInitials(name)}
      </span>
      <div>
        <strong>{name}</strong>
        <small>{label}</small>
      </div>
    </li>
  )
}
