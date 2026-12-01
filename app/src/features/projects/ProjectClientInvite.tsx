import { useProjectAccess } from '@/features/access/queries'
import { PeopleInviteModal } from '@/features/access/PeopleInviteModal'
import type { PeopleData, Person } from '@/features/access/peopleModel'
import type { ProjectRow, WorkspaceRow } from '@/shell/queries'
import { useWorkspaceAccess } from '@/lib/capabilities'
export function ProjectClientInvite({
  project,
  workspace,
  onClose,
}: {
  project: ProjectRow
  workspace: WorkspaceRow | null | undefined
  onClose: () => void
}) {
  const roster = useProjectAccess(project.id),
    access = useWorkspaceAccess(project.workspace_id)
  const people: Person[] = (roster.data ?? []).map((p) => ({
    id: p.id,
    userId: null,
    name: p.displayName,
    email: p.email,
    orgMemberId: null,
    studioRole: null,
    workspaces:
      p.kind === 'member'
        ? [
            {
              id: p.sourceId,
              workspaceId: project.workspace_id,
              role: 'member',
            },
          ]
        : [],
    externalIds:
      p.kind === 'stakeholder'
        ? [
            {
              id: p.sourceId,
              workspaceId: project.workspace_id,
              status: p.pending ? 'invited' : 'active',
            },
          ]
        : [],
    company: null,
    projects: [
      {
        id: p.id,
        projectId: project.id,
        workspaceId: project.workspace_id,
        role: p.role,
        sourceId: p.sourceId,
        source: p.kind === 'member' ? 'internal' : 'external',
        professionalLabel: p.professionalLabel,
        canSubmit: p.canSubmitDeliverables,
      },
    ],
  }))
  const data: PeopleData = {
    people,
    invitations: [],
    projects: [
      {
        id: project.id,
        name: project.name,
        workspaceId: project.workspace_id,
        clientEmail: project.client_email,
        clientCompany: project.client_company,
      },
    ],
    workspaces: [
      {
        id: project.workspace_id,
        name: workspace?.name ?? 'Workspace',
        status: workspace?.status ?? 'active',
      },
    ],
  }
  if (roster.isLoading || access.isLoading)
    return (
      <p className="project-floating-status" role="status">
        Loading invitation…
      </p>
    )
  if (roster.isError || access.isError)
    return (
      <div className="project-floating-status" role="alert">
        Could not load invitation settings.{' '}
        <button className="project-text" onClick={onClose}>
          Close
        </button>
      </div>
    )
  return (
    <PeopleInviteModal
      org={workspace?.organization_id ?? ''}
      data={data}
      permissions={{
        projects: { [project.id]: true },
        workspaces: {
          [project.workspace_id]: Boolean(access.data?.['stakeholder.invite']),
        },
      }}
      admin={false}
      externalOnly
      returnFocusId="project-invite-trigger"
      preset={{ projectId: project.id, role: 'approver' }}
      onClose={onClose}
      onInvited={() => {}}
    />
  )
}
