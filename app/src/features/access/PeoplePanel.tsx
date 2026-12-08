import { profileInitials } from '@/lib/profileInitials'
import { useConfirm } from '@/ui/dialog'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { ChevronDown } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogCloseFooter,
} from '@/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/ui/dropdown-menu'
import { humanizeError } from '@/features/shared/errors'
import {
  peopleRpc,
  usePeopleAction,
  type PeoplePermissions,
} from './peopleQueries'
import {
  addPersonToProject,
  invitationLink,
  type PreparedInvite,
} from './peopleInvites'
import {
  personProjects,
  personRemovalAccess,
  assignableProjects,
  studioRoleAccess,
  hasPersonName,
  projectLabels,
  studioLabels,
  workspaceLabels,
  type Person,
  type PeopleData,
} from './peopleModel'
import type { ProjectRole } from './queries'
export type PeoplePanelIntent = 'profile' | 'studio-role' | 'projects' | 'external-projects' | 'assign' | 'remove' | 'external-role' | 'external-remove'

export function PeoplePanel({
  person,
  data,
  org,
  admin,
  owner,
  userId,
  permissions,
  intent = 'profile',
  workspace = '',
  onInvitePrepared,
  onClose,
}: {
  person: Person
  data: PeopleData
  org: string
  admin: boolean
  owner: boolean
  userId: string
  permissions: PeoplePermissions
  intent?: PeoplePanelIntent
  workspace?: string
  onInvitePrepared?: (invite: PreparedInvite) => void
  onClose: () => void
}) {
  const confirmAction = useConfirm()

  const [roles, setRoles] = useState(false),
    [assign, setAssign] = useState(intent === 'assign'),
    [remove, setRemove] = useState(intent === 'remove'),
    [keepAssignments, setKeepAssignments] = useState(false),
    [error, setError] = useState(''),
    action = usePeopleAction()
  const { lastOwner, self, canEdit: editable } = studioRoleAccess(person, data, admin, owner, userId)
  const canRemoveStudioAuthority =
    editable && Boolean(person.orgMemberId) && person.studioRole !== 'member'
  const { lastWorkspaceOwner, removable } = personRemovalAccess(
    person, data, admin, owner, userId, permissions.workspaces,
  )
  const run = async (operation: () => Promise<unknown>) => {
    setError('')
    try {
      await action.mutateAsync(operation)
      return true
    } catch (e) {
      setError(humanizeError(e))
      return false
    }
  }
  const externalAction = intent === 'external-role' || intent === 'external-remove' || intent === 'external-projects'
  const projectPerson = externalAction
    ? { ...person, projects: person.projects.filter((assignment) => assignment.source === 'external') }
    : person
  const projects = personProjects(projectPerson, data.projects)
    .filter((project) =>
      (!externalAction || project.access?.source === 'external') &&
      (!(externalAction || intent === 'projects') || !workspace || project.workspaceId === workspace),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
  const removeProjectRole = async (project: typeof projects[number]) => {
    if (!project.access) return
    if (await confirmAction({
      title: project.inherited
        ? 'Remove the project role?'
        : 'Remove this person’s access to ' + project.name + '?',
      description: project.inherited
        ? 'Inherited administration remains.'
        : 'Their access to this project will be removed.',
      confirmLabel: 'Remove project role',
      tone: 'danger',
    })) {
      void run(() => peopleRpc('remove_project_participant', {
        p_participant_id: project.access!.id,
      }))
    }
  }
  const content = (
    <DialogContent
      placement="drawer"
      className="lign-warm people-panel"
      dirty={false}
      dismissDisabled={action.isPending || roles || assign || remove}
      onCloseAutoFocus={(event) => {
        const opener = document.getElementById('people-person-' + person.id)
        if (!opener) return
        event.preventDefault()
        opener.focus()
      }}
      onOpenAutoFocus={(event) => {
        const target = intent === 'studio-role' ? 'people-panel-studio-role'
          : intent === 'projects' || externalAction ? 'people-project-access-heading' : ''
        const field = document.getElementById(target)
        if (!field) return
        event.preventDefault()
        field.focus()
      }}
    >
      <DialogHeader className="people-panel-heading">
        <span className="people-avatar large">{hasPersonName(person) ? profileInitials(person.name) : profileInitials(person.email).slice(0, 1)}</span>
        <div>
          <DialogTitle>{person.name}</DialogTitle>
          <DialogDescription>{hasPersonName(person) ? person.email : 'Name not set'}</DialogDescription>
          {person.company && <p>{person.company}</p>}
        </div>
      </DialogHeader>
      <DialogBody>
        {(person.orgMemberId || person.workspaces.length > 0) && (
          <section>
            <h3>Studio role</h3>
            {person.studioRole ? (
              editable ? (
                <label className="people-sr-only-label">
                  Studio role
                  <select
                    id="people-panel-studio-role"
                    aria-label="Studio role"
                    value={person.studioRole}
                    disabled={action.isPending}
                    onChange={(e) => {
                      const role = e.currentTarget.value
                      void run(() =>
                        peopleRpc('change_org_member_role', {
                          p_organization_member_id: person.orgMemberId,
                          p_role: role,
                        }),
                      )
                    }}
                  >
                    {Object.entries(studioLabels).map(([id, label]) => (
                      <option
                        key={id}
                        value={id}
                        disabled={id === 'owner' && !owner}
                      >
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span className="people-pill">
                  {studioLabels[person.studioRole]}
                </span>
              )
            ) : (
              <span className="people-pill">Workspace membership</span>
            )}
            <p className="people-muted">
              Owners and admins can manage every workspace and project.
            </p>
          </section>
        )}
        {data.workspaces.length > 1 && (
          <section>
            <h3>Workspaces</h3>
            <ul className="people-access-list">
              {data.workspaces
                .filter(
                  (w) =>
                    person.workspaces.some((m) => m.workspaceId === w.id) ||
                    person.externalIds.some((s) => s.workspaceId === w.id) ||
                    projects.some((p) => p.workspaceId === w.id),
                )
                .map((w) => {
                  const member = person.workspaces.find(
                    (m) => m.workspaceId === w.id,
                  )
                  return (
                    <li key={w.id}>
                      <span>{w.name}</span>
                      <span className="people-pill">
                        {member
                          ? workspaceLabels[member.role]
                          : person.studioRole === 'owner' ||
                              person.studioRole === 'admin'
                            ? studioLabels[person.studioRole]
                            : 'Project access'}
                      </span>
                    </li>
                  )
                })}
            </ul>
          </section>
        )}
        <section>
          <h3 id="people-project-access-heading" tabIndex={-1}>Project access</h3>
          {!projects.length && (
            <p className="people-muted">No project assignments.</p>
          )}
          <ul className="people-access-list">
            {projects.map((p) => {
              const edit = Boolean(
                  admin && permissions.workspaces[p.workspaceId] && p.access,
                ),
                role = p.access
                  ? projectLabels[p.access.role]
                  : (p.inherited ?? 'Member')
              return (
                <li key={p.id}>
                  <Link
                    to={`/workspace/${p.workspaceId}/project/${p.id}/overview`}
                    className="people-project-link"
                  >
                    {p.name}
                  </Link>
                  {edit && intent === 'external-remove' ? (
                    <button type="button" className="people-text people-danger" disabled={self || action.isPending} onClick={() => void removeProjectRole(p)}>
                      Remove from project
                    </button>
                  ) : edit ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          className="people-role-button"
                          aria-label={'Project role for ' + p.name}
                          disabled={action.isPending}
                        >
                          {role}
                          <ChevronDown size={12} />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        className="lign-warm management-popover people-menu"
                      >
                        {Object.entries(projectLabels).map(([key, label]) => (
                          <DropdownMenuItem
                            key={key}
                            onSelect={() =>
                              void run(() =>
                                peopleRpc('change_project_participant_role', {
                                  p_participant_id: p.access!.id,
                                  p_role: key,
                                }),
                              )
                            }
                          >
                            {label}
                          </DropdownMenuItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          disabled={self}
                          onSelect={() => void removeProjectRole(p)}
                        >
                          {p.inherited ? 'Remove assignment' : 'Remove access'}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : (
                    <span className="people-pill">{role}</span>
                  )}
                </li>
              )
            })}
          </ul>
          {!externalAction && assignableProjects(person, data, permissions).length > 0 && (
            <button
              className="people-text"
              id={'people-add-project-' + person.id}
              onClick={() => setAssign(true)}
              disabled={action.isPending}
            >
              Add to a project
            </button>
          )}
        </section>
        {error && (
          <p role="alert" className="people-error">
            {error}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <button
          className="people-text"
          id={'people-role-help-' + person.id}
          onClick={() => setRoles(true)}
        >
          What can each role do?
        </button>
        <button
          className="people-remove"
          disabled={!removable || action.isPending}
          title={
            lastOwner || lastWorkspaceOwner
              ? 'The last owner cannot be removed'
              : undefined
          }
          onClick={() => {
            setError('')
            setKeepAssignments(false)
            setRemove(true)
          }}
        >
          {admin || person.orgMemberId
            ? 'Remove from studio'
            : 'Remove workspace access'}
        </button>
      </DialogFooter>
    </DialogContent>
  )
  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !action.isPending && !roles && !assign && !remove)
            onClose()
        }}
      >
        {content}
      </Dialog>
      {roles && (
        <RolesModal
          close={() => setRoles(false)}
          returnFocus={() =>
            document.getElementById('people-role-help-' + person.id)?.focus()
          }
        />
      )}
      {assign && (
        <ProjectAssignment
          person={person}
          data={data}
          permissions={permissions}
          onInvitePrepared={onInvitePrepared}
          close={() => setAssign(false)}
        />
      )}
      <Dialog
        open={remove}
        onOpenChange={(value) => {
          if (!action.isPending) setRemove(value)
        }}
      >
        <DialogContent
          size="sm"
          confirm
          tone="danger"
          className="lign-warm people-dialog"
        >
          <DialogHeader>
            <DialogTitle>
              {keepAssignments
                ? `Change ${person.name} to Member?`
                : `Remove ${person.name}?`}
            </DialogTitle>
            <DialogDescription>
              {admin
                ? keepAssignments
                  ? 'Their studio-wide authority will end. Their workspace and project assignments will stay active.'
                  : 'This revokes their access and pending invitations across this studio. Their activity and decisions remain in the record.'
                : 'This removes their visible workspace access and its project assignments. Their activity and decisions remain in the record.'}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {canRemoveStudioAuthority && (
              <label className="flex min-h-10 items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={keepAssignments}
                  disabled={action.isPending}
                  onChange={(event) => setKeepAssignments(event.target.checked)}
                />
                Change to Member and keep assigned access
              </label>
            )}
            {error && (
              <p role="alert" className="people-error">
                {error}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <button
              data-modal-cancel
              className="people-text"
              disabled={action.isPending}
              onClick={() => setRemove(false)}
            >
              Cancel
            </button>
            <button
              data-modal-primary
              className="people-primary"
              disabled={action.isPending || !removable}
              onClick={async () => {
                const success = await run(async () => {
                  if (canRemoveStudioAuthority && keepAssignments) {
                    await peopleRpc('change_org_member_role', {
                      p_organization_member_id: person.orgMemberId,
                      p_role: 'member',
                    })
                  } else if (admin) {
                    await peopleRpc('offboard_studio_person', {
                      p_organization_id: org,
                      p_user_id: person.userId,
                      p_email: person.email,
                    })
                  } else {
                    for (const w of person.workspaces)
                      await peopleRpc('remove_workspace_member', {
                        p_workspace_member_id: w.id,
                      })
                    for (const s of person.externalIds)
                      await peopleRpc('revoke_stakeholder', {
                        p_stakeholder_id: s.id,
                      })
                  }
                })
                if (success) {
                  setRemove(false)
                  onClose()
                }
              }}
            >
              {keepAssignments ? 'Change to Member' : 'Remove'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
function ProjectAssignment({
  person,
  data,
  permissions,
  onInvitePrepared,
  close,
}: {
  person: Person
  data: PeopleData
  permissions: PeoplePermissions
  onInvitePrepared?: (invite: PreparedInvite) => void
  close: () => void
}) {
  const [project, setProject] = useState(''),
    [role, setRole] = useState<ProjectRole>('contributor'),
    [error, setError] = useState(''),
    action = usePeopleAction()
  const external = !person.orgMemberId && !person.workspaces.length,
    projects = assignableProjects(person, data, permissions)
  const selected = projects.find((p) => p.id === project),
    roles: ProjectRole[] = external
      ? selected && permissions.workspaces[selected.workspaceId]
        ? ['approver', 'reviewer', 'observer']
        : ['approver', 'reviewer']
      : ['lead', 'contributor', 'reviewer', 'approver', 'observer'],
    effective = roles.includes(role) ? role : roles[0]
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.isPending) close()
      }}
    >
      <DialogContent
        size="md"
        className="lign-warm people-dialog"
        aria-describedby={undefined}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          ;(
            document.getElementById('people-add-project-' + person.id) ??
            document.querySelector<HTMLElement>(
              '.people-panel [aria-label="Close"]',
            )
          )?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>Add to a project</DialogTitle>
        </DialogHeader>
        <form
          className="modal-form"

          onSubmit={async (e) => {
            e.preventDefault()
            if (!selected) return
            setError('')
            try {
              const result = (await action.mutateAsync(() =>
                addPersonToProject(person, project, effective, data),
              )) as PreparedInvite | null
              if (result?.token) {
                onInvitePrepared?.(result)
                toast.info('Invitation link ready to share.', {
                  duration: 20000,
                  action: {
                    label: 'Copy link',
                    onClick: () => {
                      const link = invitationLink(result)
                      if (link) void navigator.clipboard?.writeText(link)
                    },
                  },
                })
              }
              close()
            } catch (e) {
              setError(humanizeError(e))
            }
          }}
        >
          <DialogBody className="people-form">
            <label>
              Project
              <select
                aria-label="Project"
                autoFocus
                value={project}
                required
                onChange={(e) => setProject(e.target.value)}
                disabled={action.isPending}
              >
                <option value="">Choose a project</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Project role
              <select
                aria-label="Project role"
                value={effective}
                onChange={(e) => setRole(e.target.value as ProjectRole)}
                disabled={action.isPending}
              >
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {projectLabels[r]}
                  </option>
                ))}
              </select>
            </label>
            {error && (
              <p role="alert" className="people-error">
                {error}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <button
              data-modal-cancel
              className="people-text"
              type="button"
              disabled={action.isPending}
              onClick={close}
            >
              Cancel
            </button>
            <button
              data-modal-primary
              className="people-primary"
              disabled={action.isPending || !selected}
            >
              Add to project
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
export function RolesModal({
  close,
  returnFocus,
}: {
  close: () => void
  returnFocus?: () => void
}) {
  const groups = [
    {
      scope: 'Studio',
      rows: [
        ['Studio Owner', 'Manage the whole studio and its ownership.'],
        [
          'Studio Admin',
          'Manage people, workspaces, and projects across the studio.',
        ],
        [
          'Studio Member',
          'Work in the workspaces and projects assigned to them.',
        ],
      ],
    },
    {
      scope: 'Workspace',
      rows: [
        [
          'Workspace Owner',
          'Manage the workspace, its team, and its projects. The last owner needs a replacement before removal.',
        ],
        [
          'Workspace Lead (Admin)',
          'Oversee all projects in their workspace and assign studio members to its team. Studio leadership appoints workspace leads.',
        ],
        [
          'Workspace Member',
          'Work on assigned projects within that workspace.',
        ],
      ],
    },
    {
      scope: 'Project',
      rows: [
        [
          'Project Lead',
          'Manage the project and its team, invite external reviewers and approvers, send client approval requests, and issue final packages.',
        ],
        [
          'Contributor',
          'Upload and revise drawings, submit them for internal review, and prepare client approval drafts.',
        ],
        [
          'Reviewer',
          'Review shared drawings, comment, and add redlines. Can submit deliverables when granted access.',
        ],
        [
          'Approver',
          'Review shared work and respond to assigned approval requests.',
        ],
        ['Observer (Viewer)', 'View work shared with them.'],
      ],
    },
    {
      scope: 'Shared delivery',
      rows: [
        [
          'Delivery recipient',
          'Preview and download the issued drawing packages shared with them.',
        ],
      ],
    },
  ]
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        size="lg"
        className="lign-warm people-dialog people-roles-dialog"
        onCloseAutoFocus={(e) => {
          if (returnFocus) {
            e.preventDefault()
            returnFocus()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>What can each role do?</DialogTitle>
          <DialogDescription>
            A person can hold a studio role, a workspace role, and different
            roles on individual projects.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <table>
            <thead>
              <tr>
                <th scope="col">Role</th>
                <th scope="col">Abilities</th>
              </tr>
            </thead>
            {groups.map(({ scope, rows }) => (
              <tbody key={scope}>
                <tr>
                  <th colSpan={2} scope="rowgroup">
                    {scope}
                  </th>
                </tr>
                {rows.map(([role, abilities]) => (
                  <tr key={role}>
                    <th scope="row">{role}</th>
                    <td>{abilities}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </DialogBody>
        <DialogCloseFooter />
      </DialogContent>
    </Dialog>
  )
}
