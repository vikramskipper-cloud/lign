import { profileInitials } from '@/lib/profileInitials'
import { lazy, Suspense, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Check } from 'lucide-react'
import { Badge } from '@/ui/badge'
import type { PeopleData } from '@/features/access/peopleModel'
import { usePeopleDirectory, usePeoplePermissions } from '@/features/access/peopleQueries'
import { useWorkspaceSettings } from '@/features/organization/workspaceSettings'
import type { WorkspaceRow } from '@/shell/queries'
import { useRetryOverviewQuery } from './OverviewLoading'

const PeopleInviteModal = lazy(() =>
  import('@/features/access/PeopleInviteModal').then(({ PeopleInviteModal }) => ({
    default: PeopleInviteModal,
  })),
)

type InviteMode = 'people' | 'team' | 'client'

export function useWorkspaceOverviewDetails(
  orgId: string | undefined,
  workspace: WorkspaceRow | undefined,
  isAdmin: boolean,
) {
  const directory = usePeopleDirectory(orgId ?? '', workspace ? [workspace] : [], Boolean(workspace))
  const settings = useWorkspaceSettings(orgId, Boolean(workspace && isAdmin))
  const [inviting, setInviting] = useState<InviteMode | null>(null)
  const members = directory.data?.people.filter((person) =>
    person.workspaces.some((membership) => membership.workspaceId === workspace?.id),
  ) ?? []
  const settingsLead = settings.data?.workspaces.find((entry) => entry.id === workspace?.id)?.lead
  const retry = useRetryOverviewQuery()
  const retryDirectory = () => retry('people-directory', [orgId, workspace ? [workspace.id] : []], directory.refetch)
  return { directory, retryDirectory, members, settingsLead, inviting, setInviting }
}

export function WorkspaceCard({
  workspace, lead, members, canManage, isAdmin, onInvite,
}: {
  workspace: WorkspaceRow
  lead: string | null
  members: { id: string; name: string }[]
  canManage: boolean
  isAdmin: boolean
  onInvite: () => void
}) {
  const filters = new URLSearchParams({ org: workspace.organization_id, workspace: workspace.id })
  return (
    <section className="home-card workspace-overview-card" aria-labelledby="workspace-card-title">
      <h2 id="workspace-card-title">Workspace</h2>
      <dl>
        <div>
          <dt>Lead</dt>
          <dd>{lead ?? 'No lead shown'}</dd>
        </div>
        <div>
          <dt>Members</dt>
          <dd>
            {members.length > 0 ? (
              <ul className="workspace-overview-avatars" aria-label={`${members.length} workspace ${members.length === 1 ? 'member' : 'members'}`}>
                {members.slice(0, 5).map((member) => (
                  <li key={member.id} title={member.name} aria-label={member.name}>{profileInitials(member.name)}</li>
                ))}
                {members.length > 5 && <li aria-label={`${members.length - 5} more members`}>+{members.length - 5}</li>}
              </ul>
            ) : 'No members shown'}
          </dd>
        </div>
      </dl>
      {canManage && (
        <div className="workspace-overview-actions">
          <button id="workspace-overview-invite" className="home-button" onClick={onInvite}>
            Invite people
          </button>
          <Link className="home-button" to={isAdmin
            ? `/settings/workspaces?${filters}`
            : `/workspace/${workspace.id}/settings`}>
            Settings
          </Link>
        </div>
      )}
    </section>
  )
}

export function WorkspaceSetup({
  newProject, projectDone, teamDone, clientDone, canInvite, onInvite,
}: {
  newProject: ReactNode
  projectDone: boolean
  teamDone: boolean
  clientDone: boolean
  canInvite: boolean
  onInvite: (mode: InviteMode) => void
}) {
  const steps = [
    {
      title: 'Create your first project',
      description: 'Name it, pick a lead, then write the brief.',
      done: projectDone,
      action: newProject,
    },
    {
      title: 'Invite your team',
      description: "Designers and colleagues who’ll work on projects here.",
      done: teamDone,
      action: (
        <button id="workspace-setup-team" className="home-button" disabled={!canInvite} onClick={() => onInvite('team')}>
          Invite team
        </button>
      ),
    },
    {
      title: 'Invite a client approver',
      description: 'They use the email link to sign in, review, and approve.',
      done: clientDone,
      action: (
        <button id="workspace-setup-client" className="home-button" disabled={!projectDone || !canInvite} onClick={() => onInvite('client')}>
          {projectDone ? 'Invite client' : 'After your first project'}
        </button>
      ),
    },
  ]
  return (
    <section className="home-card workspace-setup" aria-labelledby="workspace-setup-title">
      <header>
        <h2 id="workspace-setup-title">Set up <em>this workspace.</em></h2>
        <p>Each step takes about a minute. You can come back to any of them.</p>
      </header>
      <ol>
        {steps.map((step, index) => (
          <li key={step.title} data-first={index === 0} data-done={step.done}>
            <span className="workspace-step-number" aria-hidden="true">
              {step.done ? <Check size={17} /> : index + 1}
            </span>
            <div>
              <h3>{step.title}</h3>
              <p>{step.description}</p>
            </div>
            {step.done ? <Badge variant="success">Done</Badge> : step.action}
          </li>
        ))}
      </ol>
    </section>
  )
}

export function WorkspaceInvite({
  workspace, data, mode, onClose,
}: {
  workspace: WorkspaceRow
  data: PeopleData
  mode: InviteMode
  onClose: () => void
}) {
  const permissions = usePeoplePermissions(data, workspace.organization_id)
  if (permissions.isError) {
    return (
      <p className="home-project-notice" role="alert">
        Could not check invitation access. <button className="home-retry" onClick={() => void permissions.refetch()}>Try again</button>
        <button className="home-retry" onClick={onClose}>Close</button>
      </p>
    )
  }
  if (!permissions.data) return <p className="studio-meta" role="status">Checking invitation access…</p>
  if (!permissions.data.workspaces[workspace.id]) {
    return (
      <p className="home-project-notice" role="alert">
        Invitation access is unavailable for this workspace.
        <button className="home-retry" onClick={onClose}>Close</button>
      </p>
    )
  }

  return (
    <Suspense fallback={<p className="studio-meta" role="status">Loading invitations…</p>}>
      <PeopleInviteModal
        org={workspace.organization_id}
        data={data}
        permissions={permissions.data}
        admin={false}
        teamOnly={mode === 'team'}
        externalOnly={mode === 'client'}
        onClose={onClose}
        returnFocusId={mode === 'people' ? 'workspace-overview-invite' : `workspace-setup-${mode}`}
      />
    </Suspense>
  )
}
