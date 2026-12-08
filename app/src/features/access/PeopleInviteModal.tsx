import { useRef, useState } from 'react'
import { X } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
  DialogHeader,
} from '@/ui/dialog'
import { toast } from 'sonner'
import { humanizeError } from '@/features/shared/errors'
import { EMAIL_RE } from '@/features/projects/newProject'
import { usePeopleAction } from './peopleQueries'
import {
  prepareInvite,
  addPersonToProject,
  invitationLink,
  type PreparedInvite,
} from './peopleInvites'
import { projectLabels, studioLabels, type PeopleData } from './peopleModel'
import type { PeoplePermissions } from './peopleQueries'
import type { ProjectRole } from './queries'
import './people.css'
export function PeopleInviteModal({
  org,
  data,
  permissions,
  admin,
  onClose,
  onInvited,
  preset,
  externalOnly = false,
  teamOnly = false,
  returnFocusId = 'people-invite-trigger',
}: {
  org: string
  data: PeopleData
  permissions: PeoplePermissions
  admin: boolean
  onClose: () => void
  onInvited?: (invites: PreparedInvite[]) => void
  preset?: { projectId: string; role?: ProjectRole }
  externalOnly?: boolean
  teamOnly?: boolean
  returnFocusId?: string
}) {
  const canTeam =
      !externalOnly &&
      (admin || Object.values(permissions.workspaces).some(Boolean)),
    [kind, setKind] = useState<'team' | 'external'>(
      preset ? 'external' : canTeam ? 'team' : 'external',
    ),
    [emails, setEmails] = useState<string[]>([]),
    [draft, setDraft] = useState(''),
    [role, setRole] = useState('member'),
    [projectRole, setProjectRole] = useState<ProjectRole>(
      preset?.role ?? (canTeam ? 'contributor' : 'approver'),
    ),
    [project, setProject] = useState(preset?.projectId ?? ''),
    [selectedProjects, setSelectedProjects] = useState<string[]>([]),
    [workspace, setWorkspace] = useState(
      data.workspaces.find((w) => permissions.workspaces[w.id])?.id ?? '',
    ),
    [error, setError] = useState(''),
    [results, setResults] = useState<PreparedInvite[]>([]),
    [processed, setProcessed] = useState<string[]>([]),
    action = usePeopleAction(),
    input = useRef<HTMLInputElement>(null)
  const projects = data.projects.filter((p) => permissions.projects[p.id]),
    chosen = projects.find((p) => p.id === project),
    allowedExternalRoles: ProjectRole[] =
      chosen && permissions.workspaces[chosen.workspaceId]
        ? ['approver', 'reviewer', 'observer']
        : ['approver', 'reviewer']
  const activeEmails = [
      ...new Set(
        [...emails, ...draft.split(/[,;\s]+/).filter(Boolean)].map((e) =>
          e.toLowerCase(),
        ),
      ),
    ],
    canAssign =
      activeEmails.length > 0 &&
      activeEmails.every((email) =>
        data.people.some((p) => p.email === email && p.workspaces.length > 0),
      )
  const commit = () => {
    const parts = draft
      .split(/[,;\s]+/)
      .filter(Boolean)
      .map((e) => e.trim().toLowerCase())
    if (parts.some((e) => e.length > 254 || !EMAIL_RE.test(e))) {
      setError('Enter a valid email address.')
      return false
    }
    setEmails((old) => [...new Set([...old, ...parts])])
    setDraft('')
    setError('')
    return true
  }
  const close = () => {
    if (action.isPending) return
    onClose()
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (action.isPending) return
    const recipients = activeEmails.filter((e) => !processed.includes(e))
    if (
      !recipients.length ||
      recipients.some((e) => e.length > 254 || !EMAIL_RE.test(e))
    ) {
      setError('Enter at least one valid email address.')
      input.current?.focus()
      return
    }
    if (
      kind === 'external' &&
      (!chosen || !allowedExternalRoles.includes(projectRole))
    ) {
      setError('Choose a project and an available project role.')
      return
    }
    if (kind === 'team' && !admin && !workspace) {
      setError('Choose a workspace.')
      return
    }
    if (kind === 'team' && selectedProjects.length) {
      const unsupported = recipients.some((email) =>
        selectedProjects.some((id) => {
          const project = data.projects.find((p) => p.id === id)
          const person = data.people.find((p) => p.email === email)
          return (
            !project ||
            !person?.workspaces.some(
              (w) => w.workspaceId === project.workspaceId,
            )
          )
        }),
      )
      if (unsupported) {
        setError(
          'New team members must accept workspace access before project roles can be assigned. Clear the project selection to invite them first.',
        )
        return
      }
    }
    setError('')
    const sent: PreparedInvite[] = [],
      done: string[] = [],
      failed: string[] = []
    await action.mutateAsync(async () => {
      for (const email of recipients) {
        try {
          const person = data.people.find((p) => p.email === email)
          if (
            kind === 'team' &&
            person &&
            (admin
              ? person.orgMemberId
              : person.workspaces.some((w) => w.workspaceId === workspace))
          ) {
            if (!selectedProjects.length)
              throw new Error(
                'Already a team member. Select projects to add access.',
              )
            for (const id of selectedProjects) {
              if (!person.projects.some((p) => p.projectId === id))
                await addPersonToProject(person, id, projectRole, data)
            }
            done.push(email)
            continue
          }
          const result = await prepareInvite(
            kind === 'external'
              ? 'external'
              : admin
                ? 'organization'
                : 'workspace',
            org,
            chosen?.workspaceId ?? workspace,
            email,
            kind === 'external' ? projectRole : role,
            kind === 'external' ? project : undefined,
            person,
          )
          sent.push(result)
          done.push(email)
        } catch (err) {
          failed.push(email + ': ' + humanizeError(err))
        }
      }
    })
    setResults((old) => [...old, ...sent])
    setProcessed((old) => [...old, ...done])
    setEmails(activeEmails)
    setDraft('')
    if (done.length) {
      onInvited?.(sent)
      const queued = sent.filter((s) => s.queued).length
      toast.success(
        queued
          ? `${queued} invitation${queued === 1 ? '' : 's'} queued.`
          : `${done.length} access update${done.length === 1 ? '' : 's'} saved.`,
      )
    }
    if (failed.length) setError(failed.join('\n'))
    else if (!sent.some((s) => s.token)) onClose()
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        size="md"
        dirty={
          results.length ? false : Boolean(draft || emails.length) || undefined
        }
        dismissDisabled={action.isPending}
        initialFocusRef={input}
        className="lign-warm people-dialog"
        aria-describedby="people-invite-description"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          document.getElementById(returnFocusId)?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>Invite people</DialogTitle>
          <DialogDescription id="people-invite-description">
            Choose who to invite and where they need access.
          </DialogDescription>
        </DialogHeader>
        <form className="modal-form" onSubmit={submit} noValidate>
          <DialogBody className="people-form">
            <label>
              Emails
              <div className="people-email-input">
                {emails.map((email) => (
                  <span className="people-email-chip" key={email}>
                    {email}
                    <button
                      type="button"
                      aria-label={'Remove ' + email}
                      disabled={action.isPending || processed.includes(email)}
                      onClick={() =>
                        setEmails((old) => old.filter((v) => v !== email))
                      }
                    >
                      <X size={13} />
                    </button>
                  </span>
                ))}
                <input
                  autoFocus
                  ref={input}
                  aria-label="Emails"
                  inputMode="email"
                  placeholder="name@company.com"
                  value={draft}
                  disabled={action.isPending}
                  onChange={(e) => {
                    const value = e.target.value
                    setDraft(value)
                    if (
                      value.endsWith(',') &&
                      value
                        .slice(0, -1)
                        .split(',')
                        .every((x) => EMAIL_RE.test(x.trim()))
                    ) {
                      setEmails((old) => [
                        ...new Set([
                          ...old,
                          ...value
                            .slice(0, -1)
                            .split(',')
                            .map((x) => x.trim().toLowerCase()),
                        ]),
                      ])
                      setDraft('')
                    }
                    setError('')
                  }}
                  onKeyDown={(e) => {
                    if ((e.key === 'Enter' || e.key === ',') && draft.trim()) {
                      e.preventDefault()
                      commit()
                    }
                  }}
                />
              </div>
            </label>
            <fieldset
              className="people-invite-as"
              disabled={action.isPending || processed.length > 0}
            >
              <legend>Invite as</legend>
              <div>
                {[
                  { id: 'team', label: 'Team member', disabled: !canTeam },
                  {
                    id: 'external',
                    label: 'Client / external',
                    disabled: teamOnly || !projects.length,
                  },
                ].map((t) => (
                  <label key={t.id} className={kind === t.id ? 'selected' : ''}>
                    <input
                      type="radio"
                      name="invite-kind"
                      value={t.id}
                      checked={kind === t.id}
                      disabled={t.disabled}
                      onChange={() => {
                        setKind(t.id as typeof kind)
                        setProjectRole(
                          t.id === 'team' ? 'contributor' : 'approver',
                        )
                        setSelectedProjects([])
                        setRole('member')
                        setError('')
                      }}
                    />
                    {t.label}
                  </label>
                ))}
              </div>
            </fieldset>
            {kind === 'team' ? (
              <>
                {!admin && (
                  <label>
                    Workspace
                    <select
                      aria-label="Workspace"
                      value={workspace}
                      onChange={(e) => setWorkspace(e.target.value)}
                      disabled={action.isPending || processed.length > 0}
                    >
                      {data.workspaces
                        .filter((w) => permissions.workspaces[w.id])
                        .map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                <label>
                  {admin ? 'Studio role' : 'Workspace role'}
                  <select
                    aria-label={admin ? 'Studio role' : 'Workspace role'}
                    value={role}
                    disabled={action.isPending || processed.length > 0}
                    onChange={(e) => setRole(e.target.value)}
                  >
                    <option value="member">{studioLabels.member}</option>
                    {admin && (
                      <option value="admin">{studioLabels.admin}</option>
                    )}
                  </select>
                </label>
                <fieldset
                  className="people-project-choices"
                  disabled={
                    action.isPending || !canAssign || processed.length > 0
                  }
                >
                  <legend>Projects (optional)</legend>
                  {projects.map((p) => (
                    <label key={p.id}>
                      <input
                        type="checkbox"
                        checked={selectedProjects.includes(p.id)}
                        disabled={
                          !activeEmails.every((email) =>
                            data.people
                              .find((person) => person.email === email)
                              ?.workspaces.some(
                                (w) => w.workspaceId === p.workspaceId,
                              ),
                          )
                        }
                        onChange={(e) =>
                          setSelectedProjects((old) =>
                            e.target.checked
                              ? [...old, p.id]
                              : old.filter((id) => id !== p.id),
                          )
                        }
                      />
                      {p.name}
                    </label>
                  ))}
                </fieldset>
                {!canAssign && (
                  <p className="people-muted">
                    Project roles can be assigned after new members accept
                    workspace access.
                  </p>
                )}
                {!!selectedProjects.length && (
                  <label>
                    Project role
                    <select
                      aria-label="Project role"
                      value={projectRole}
                      disabled={action.isPending}
                      onChange={(e) =>
                        setProjectRole(e.target.value as ProjectRole)
                      }
                    >
                      {Object.entries(projectLabels).map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            ) : (
              <>
                <label>
                  Project
                  <select
                    aria-label="Project"
                    required
                    value={project}
                    disabled={action.isPending || processed.length > 0}
                    onChange={(e) => {
                      setProject(e.target.value)
                      setProjectRole('approver')
                    }}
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
                    value={projectRole}
                    disabled={action.isPending || processed.length > 0}
                    onChange={(e) =>
                      setProjectRole(e.target.value as ProjectRole)
                    }
                  >
                    {allowedExternalRoles.map((role) => (
                      <option key={role} value={role}>
                        {projectLabels[role]}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="people-muted">
                  They receive access to this project. Sign-in is required to
                  respond.
                </p>
              </>
            )}
            {results.some((r) => r.token) && (
              <div className="people-invite-results" role="status">
                <p>Invitation links are also ready to share.</p>
                {results
                  .filter((r) => r.token)
                  .map((r) => (
                    <div key={r.email}>
                      <span>{r.email}</span>
                      <button
                        type="button"
                        className="people-text"
                        onClick={() => {
                          const link = invitationLink(r)
                          if (link) void navigator.clipboard?.writeText(link)
                        }}
                      >
                        Copy link
                      </button>
                    </div>
                  ))}
              </div>
            )}
            {error && (
              <p role="alert" className="people-error">
                {error}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <button
              type="button"
              className="people-text"
              disabled={action.isPending}
              onClick={close}
            >
              {processed.length ? 'Done' : 'Cancel'}
            </button>
            <button
              data-modal-primary
              className="people-primary"
              disabled={
                action.isPending ||
                !activeEmails.some((e) => !processed.includes(e))
              }
            >
              {action.isPending
                ? 'Sending…'
                : processed.length
                  ? 'Retry remaining'
                  : 'Send invites'}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
