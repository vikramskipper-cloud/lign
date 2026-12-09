import { useId, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { X } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogBody, DialogFooter, DialogHeader } from '@/ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip'
import { toast } from 'sonner'
import { humanizeError } from '@/features/shared/errors'
import { EMAIL_RE } from '@/features/projects/newProject'
import { usePeopleAction, type PeoplePermissions } from './peopleQueries'
import { prepareInvite, invitationLink, type PreparedInvite } from './peopleInvites'
import { isTeam, type PeopleData } from './peopleModel'
import type { ProjectRole } from './queries'
import { InvitePicker } from './InvitePicker'
import './people.css'

const invitationTypes = [
  { id: 'team', label: 'Team member', description: 'Works inside the studio on projects.' },
  { id: 'external', label: 'Client / external', description: 'Reviews and approves one project.' },
] as const
const studioRoles = [
  { id: 'member', label: 'Member', description: 'Works on projects they’re added to.' },
  { id: 'admin', label: 'Admin', description: 'Also manages workspaces, people and settings.' },
] as const
const projectRoles = [
  { id: 'approver', label: 'Approver', description: 'Reviews and approves or requests changes.' },
  { id: 'reviewer', label: 'Reviewer', description: 'Can view and comment, but not approve.' },
] as const
const splitEmails = (value: string) => value.toLowerCase().split(/[,;\s]+/).filter(Boolean)
const validEmail = (email: string) => email.length <= 254 && EMAIL_RE.test(email)

function InviteChoices<Value extends string>({ label, choices, value, onChange, disabled, cards = false }: {
  label: string
  choices: readonly { id: Value; label: string; description: string; disabled?: boolean }[]
  value: Value
  onChange: (value: Value) => void
  disabled: boolean
  cards?: boolean
}) {
  const descriptionId = useId()
  return <fieldset className={`invite-choices ${cards ? 'invite-type' : 'invite-roles'}`} disabled={disabled}>
    <legend>{label}</legend>
    <div>
      {choices.map((choice) => <label key={choice.id} data-selected={value === choice.id}>
        <input type="radio" name={label} aria-label={choice.label} aria-describedby={descriptionId + choice.id} checked={value === choice.id} disabled={choice.disabled}
          onChange={() => onChange(choice.id)} />
        <span><strong>{choice.label}</strong><small id={descriptionId + choice.id}>{choice.description}</small></span>
      </label>)}
    </div>
  </fieldset>
}

export function PeopleInviteModal({
  org, data, permissions, admin, onClose, onInvited, onViewInvited, preset,
  externalOnly = false, teamOnly = false, allowObserver = false, initialEmail = '', returnFocusId = 'people-invite-trigger',
}: {
  org: string
  data: PeopleData
  permissions: PeoplePermissions
  admin: boolean
  onClose: () => void
  onInvited?: (invites: PreparedInvite[]) => void
  onViewInvited?: () => void
  preset?: { projectId: string; role?: ProjectRole }
  allowObserver?: boolean
  initialEmail?: string
  externalOnly?: boolean
  teamOnly?: boolean
  returnFocusId?: string
}) {
  const navigate = useNavigate()
  const workspaces = data.workspaces.filter((workspace) => permissions.workspaces[workspace.id])
  const projects = data.projects.filter((project) => permissions.projects[project.id])
  const canTeam = !externalOnly && (admin || Boolean(workspaces.length))
  const canExternal = !teamOnly && Boolean(projects.length)
  const [kind, setKind] = useState<'team' | 'external'>(preset || !canTeam ? 'external' : 'team')
  const [emails, setEmails] = useState<string[]>(splitEmails(initialEmail))
  const [draft, setDraft] = useState('')
  const [role, setRole] = useState<'member' | 'admin'>('member')
  const [projectRole, setProjectRole] = useState<'approver' | 'reviewer' | 'observer'>(preset?.role === 'reviewer' ? 'reviewer' : 'approver')
  const [project, setProject] = useState(preset?.projectId ?? '')
  const [workspace, setWorkspace] = useState(workspaces[0]?.id ?? '')
  const [messageOpen, setMessageOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [results, setResults] = useState<PreparedInvite[]>([])
  const action = usePeopleAction()
  const input = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)
  const chosen = projects.find((entry) => entry.id === project)
  const observer = { id: 'observer', label: 'Observer', description: 'Can view shared project information.' } as const
  const availableProjectRoles = allowObserver && chosen && permissions.workspaces[chosen.workspaceId]
    ? [...projectRoles, observer] : projectRoles
  const activeEmails = [...new Set([...emails, ...splitEmails(draft)])]
  const alreadyMembers = new Set(data.people.filter((person) =>
    (kind === 'team' && !admin)
      ? person.workspaces.some((entry) => entry.workspaceId === workspace)
      : isTeam(person),
  ).map((person) => person.email.toLowerCase()))
  const recipients = activeEmails.filter((email) =>
    validEmail(email) && !alreadyMembers.has(email) && !results.some((result) => result.email === email),
  )
  const canSend = recipients.length > 0 && (kind === 'team' ? canTeam && (admin || workspaces.some(({ id }) => id === workspace)) : canExternal && Boolean(chosen) && availableProjectRoles.some((entry) => entry.id === projectRole))
  const fieldsLocked = action.isPending || results.length > 0
  const remember = (value: string) => {
    setEmails((current) => [...new Set([...current, ...splitEmails(value)])])
    setDraft('')
  }

  function viewInvited() {
    onClose()
    onViewInvited?.()
    if (kind === 'external' && chosen) {
      navigate(`/workspace/${chosen.workspaceId}/project/${chosen.id}/people`)
      return
    }
    navigate('/people?' + new URLSearchParams({ ...(org ? { org } : {}), tab: 'invited' }))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current || !canSend) return
    submitting.current = true
    remember(draft)
    setError('')
    const sent: PreparedInvite[] = []
    const failed: string[] = []
    try {
      await action.mutateAsync(async () => {
        for (const email of recipients) {
          try {
            sent.push(await prepareInvite(
              kind === 'external' ? 'external' : admin ? 'organization' : 'workspace',
              org, chosen?.workspaceId ?? workspace, email,
              kind === 'external' ? projectRole : role, kind === 'external' ? project : undefined,
              data.people.find((person) => person.email === email), message,
            ))
          } catch (err) { failed.push(`${email}: ${humanizeError(err)}`) }
        }
      })
      setResults((current) => [...current, ...sent])
      if (sent.length) {
        onInvited?.(sent)
        const queued = sent.filter((result) => result.queued).length
        const links = sent.filter((result) => result.token && !result.queued).length
        if (queued) toast.success(queued === 1 ? '1 invite sent' : `${queued} invites sent`, {
          action: { label: 'View invited', onClick: viewInvited },
        })
        if (links) toast.info(links === 1 ? '1 invite link is ready to share' : `${links} invite links are ready to share`, {
          action: { label: 'View invited', onClick: viewInvited },
        })
        if (sent.some((result) => !result.token)) toast.success('Project access updated')
      }
      if (failed.length) setError(failed.join('\n'))
      else if (!sent.some((result) => result.token)) onClose()
    } finally {
      submitting.current = false
    }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !action.isPending) onClose() }}>
    <DialogContent size="md" className="lign-warm people-dialog invite-people-dialog"
      dirty={Boolean(!results.length && (draft || emails.length || message))}
      dismissDisabled={action.isPending} initialFocusRef={input}
      onCloseAutoFocus={(event) => {
        const trigger = document.getElementById(returnFocusId)
        if (trigger) { event.preventDefault(); trigger.focus() }
      }}>
      <DialogHeader>
        <DialogTitle>Invite people</DialogTitle>
        <DialogDescription>Invite your team or a client to a project.</DialogDescription>
      </DialogHeader>
      <form className="modal-form" onSubmit={submit} noValidate>
        <DialogBody className="people-form invite-form">
          <div className="invite-email-field">
            <label htmlFor="invite-people-emails">Emails</label>
            <div className="people-email-input" onClick={() => input.current?.focus()}>
              {emails.map((email) => {
                const invalid = !validEmail(email)
                return <span className="people-email-chip" data-invalid={invalid} key={email}>
                  {invalid ? <Tooltip>
                    <TooltipTrigger asChild><span tabIndex={0}>{email}</span></TooltipTrigger>
                    <TooltipContent className="z-[110]">Not a valid email</TooltipContent>
                  </Tooltip> : <span>{email}</span>}
                  <button type="button" aria-label={`Remove ${email}`} disabled={action.isPending}
                    onClick={(event) => { event.stopPropagation(); setEmails((current) => current.filter((item) => item !== email)); input.current?.focus() }}>
                    <X size={14} aria-hidden="true" />
                  </button>
                </span>
              })}
              <input id="invite-people-emails" ref={input} autoComplete="off" inputMode="email"
                placeholder="name@company.com, another@company.com" value={draft} disabled={action.isPending}
                onBlur={() => { if (draft.trim()) remember(draft) }}
                onChange={(event) => {
                  const value = event.target.value
                  if (/[,;\s]/.test(value)) remember(value)
                  else setDraft(value)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && draft.trim() && !event.nativeEvent.isComposing) {
                    event.preventDefault(); remember(draft)
                  }
                }}
                onPaste={(event) => {
                  const pasted = event.clipboardData.getData('text')
                  if (!pasted.trim()) return
                  event.preventDefault()
                  remember([draft, pasted].filter(Boolean).join(' '))
                }} />
            </div>
            {activeEmails.filter((email) => alreadyMembers.has(email)).map((email) =>
              <p className="people-muted" key={email}>{email} is already in the studio</p>)}
          </div>
          {!teamOnly && !externalOnly && <InviteChoices label="Invite as" cards value={kind} disabled={fieldsLocked} onChange={setKind}
            choices={invitationTypes.map((choice) => ({ ...choice, disabled: choice.id === 'team' ? !canTeam : !canExternal }))} />}
          {kind === 'team' ? <>
            {!admin && <InvitePicker label="Workspace" value={workspace} choices={workspaces} disabled={fieldsLocked} onChange={setWorkspace} />}
            <InviteChoices label={admin ? 'Studio role' : 'Workspace role'} value={role} disabled={fieldsLocked}
              choices={admin ? studioRoles : studioRoles.slice(0, 1)} onChange={setRole} />
            {teamOnly && <p className="people-muted">Inviting a client? Do it from a project or the client’s page.</p>}
            <p className="people-muted">You can add them to projects once they join.</p>
          </> : <>
            <InvitePicker label="Project" value={project} disabled={fieldsLocked}
              choices={projects.map((entry) => ({ ...entry, context: data.workspaces.find(({ id }) => id === entry.workspaceId)?.name }))}
              onChange={(id) => { setProject(id); setProjectRole('approver') }} />
            <InviteChoices label="Project role" value={projectRole} disabled={fieldsLocked} choices={availableProjectRoles} onChange={setProjectRole} />
            <p className="people-muted">They’ll get an email invite to this project only. Sign-in is required to respond.</p>
          </>}
          <div className="invite-message">
            {messageOpen ? <label>Message<textarea rows={3} maxLength={1000} value={message} disabled={fieldsLocked}
              onChange={(event) => setMessage(event.target.value)} /></label> :
              <button type="button" className="people-text" disabled={fieldsLocked} onClick={() => setMessageOpen(true)}>Add a message</button>}
          </div>
          {results.some((result) => result.token) && <div className="people-invite-results" role="status">
            <p>Invitation links are ready to share.</p>
            {results.filter((result) => result.token).map((result) =>
              <div key={result.email}><span>{result.email}</span><button type="button" className="people-text"
                onClick={() => {
                  const link = invitationLink(result)
                  if (link) void navigator.clipboard?.writeText(link)
                }}>Copy link</button></div>)}
          </div>}
          {error && <p role="alert" className="people-error">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <button type="button" className="people-text" disabled={action.isPending}
            data-modal-cancel={!results.length ? true : undefined} onClick={onClose}>{results.length ? 'Done' : 'Cancel'}</button>
          {results.some((result) => result.token) && !recipients.length ? (
            <button data-modal-primary className="people-primary" type="button" onClick={viewInvited}>View invited</button>
          ) : <button data-modal-primary className="people-primary invite-send" type="submit" disabled={action.isPending || !canSend}>
            {action.isPending ? 'Sending…' : recipients.length > 1 ? `Send ${recipients.length} invites` : 'Send invite'}
          </button>}
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
