import { useEffect, useId, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { ChevronDown, X } from 'lucide-react'
import { useSession } from '@/auth/SessionProvider'
import { useWorkspace, useWorkspaces, type WorkspaceRow } from '@/shell/queries'
import { useManageableWorkspaces } from '@/features/oversight/homeQueries'
import { persistLastWorkspace } from '@/shell/WorkspaceSwitcher'
import {
  CODE_RE,
  EMAIL_RE,
  CodeTakenError,
  PermissionError,
  deriveCode,
  suggestCode,
  availableProjectCode,
  useSuggestedProjectCode,
  useCreateProject,
  useWorkspaceMemberOptions,
  type CreatedInvite,
} from './newProject'
import type { ClientDetails } from './ClientDetailsFields'
import '@/styles/auth-theme.css'
import './new-project.css'
interface Props {
  workspaceId: string
  workspaces?: WorkspaceRow[]
  open: boolean
  onOpenChange: (open: boolean) => void
}
export function NewProjectDialog(props: Props) {
  // Each opening starts a fresh form; workspace changes inside it retain the typed basics.
  return props.open ? <ProjectForm {...props} /> : null
}
function ProjectForm({
  workspaceId: initialWorkspace,
  workspaces: provided,
  onOpenChange,
}: Props) {
  const { user } = useSession(),
    navigate = useNavigate(),
    uid = useId(),
    workspace = useWorkspace(initialWorkspace),
    allWorkspaces = useWorkspaces()
  const orgWorkspaces = (allWorkspaces.data ?? []).filter(
    (w) =>
      w.organization_id === workspace.data?.organization_id &&
      w.status === 'active',
  )
  const manageable = useManageableWorkspaces(
    provided ? undefined : workspace.data?.organization_id,
    orgWorkspaces,
  )
  const options =
    provided ?? orgWorkspaces.filter((w) => manageable.data?.includes(w.id))
  const [workspaceId, setWorkspaceId] = useState(initialWorkspace),
    members = useWorkspaceMemberOptions(workspaceId),
    create = useCreateProject(workspaceId)
  const [name, setName] = useState(''),
    [customCode, setCustomCode] = useState<string | null>(null),
    [editingCode, setEditingCode] = useState(false),
    [lead, setLead] = useState<string | null>(null)
  const [emails, setEmails] = useState<string[]>([]),
    [emailDraft, setEmailDraft] = useState(''),
    [detailsOpen, setDetailsOpen] = useState(false)
  const [details, setDetails] = useState<ClientDetails>({
    clientCompany: '',
    clientContactName: '',
    clientEmail: '',
    clientPhone: '',
  })
  const [errors, setErrors] = useState<Record<string, string>>({}),
    [banner, setBanner] = useState(''),
    [resolving, setResolving] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null),
    codeRef = useRef<HTMLInputElement>(null),
    emailRef = useRef<HTMLInputElement>(null),
    flight = useRef(false)
  const busy = resolving || create.isPending,
    base = (customCode ?? deriveCode(name)).trim().toUpperCase(),
    [probe, setProbe] = useState('')
  useEffect(() => {
    const t = window.setTimeout(() => setProbe(base), 300)
    return () => window.clearTimeout(t)
  }, [base])
  const suggested = useSuggestedProjectCode(workspaceId, probe)
  const suggestedCode = probe === base ? suggested.data?.code : undefined,
    code = suggestedCode ?? base,
    clash = suggestedCode && suggestedCode !== base ? `${base} is taken` : ''
  const me = members.data?.find((m) => m.userId === user?.id),
    effectiveLead = lead ?? me?.memberId ?? ''
  const dirty = Boolean(
    name ||
    emailDraft ||
    emails.length ||
    customCode ||
    Object.values(details).some(Boolean),
  )
  const close = () => {
    if (flight.current || busy) return
    if (
      dirty &&
      !window.confirm('Discard this project? What you typed will be lost.')
    )
      return
    onOpenChange(false)
  }
  const clearError = (field: string) =>
    setErrors((old) => {
      const next = { ...old }
      delete next[field]
      return next
    })
  const commitEmails = (
    text: string,
    includeDraft = false,
  ): string[] | null => {
    const parts = text
      .split(/[,;\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
    if (parts.some((email) => email.length > 254 || !EMAIL_RE.test(email))) {
      setErrors((old) => ({
        ...old,
        email: "That doesn't look like an email address.",
      }))
      emailRef.current?.focus()
      return null
    }
    const next = [...new Set([...emails, ...parts])]
    if (!includeDraft) {
      setEmails(next)
      setEmailDraft('')
      clearError('email')
    }
    return next
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (flight.current) return
    const next: Record<string, string> = {},
      trimmed = name.trim(),
      clientEmails = commitEmails(emailDraft, true)
    if (!trimmed) next.name = 'Give the project a name.'
    else if (trimmed.length > 120) next.name = 'Use up to 120 characters.'
    if (!base || !CODE_RE.test(base))
      next.code =
        'Use up to 16 letters, digits or dashes, starting with a letter or digit.'
    const contact =
      clientEmails?.[0] ?? details.clientEmail.trim().toLowerCase()
    if (contact && (!EMAIL_RE.test(contact) || contact.length > 254))
      next.contact = 'Enter a valid contact email.'
    if (!clientEmails) {
      setErrors((old) => ({ ...old, ...next }))
      return
    }
    setErrors(next)
    if (Object.keys(next).length) {
      if (next.name) nameRef.current?.focus()
      else if (next.code) {
        setEditingCode(true)
        window.setTimeout(() => codeRef.current?.focus(), 0)
      } else setDetailsOpen(true)
      return
    }
    if (members.isError) {
      setBanner(
        'Could not load project leads. Retry before creating the project.',
      )
      return
    }
    flight.current = true
    setResolving(true)
    setBanner('')
    setEmails(clientEmails)
    setEmailDraft('')
    try {
      let allocated = await availableProjectCode(workspaceId, base)
      // Only a confirmed uniqueness rejection can retry creation: the rejected RPC rolled back.
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const result = await create.mutateAsync({
            name: trimmed,
            code: allocated.code,
            description: null,
            leadMemberId:
              effectiveLead && effectiveLead !== me?.memberId
                ? effectiveLead
                : null,
            clientEmails,
            ...details,
            clientEmail: contact,
          })
          persistLastWorkspace(workspaceId)
          onOpenChange(false)
          const count = clientEmails.length
          toast.success(
            'Project created.' +
              (count
                ? result.queuedInviteCount === count
                  ? ` Invites queued for ${count} approver${count === 1 ? '' : 's'}.`
                  : ` ${count} approver${count === 1 ? '' : 's'} added.`
                : ''),
          )
          surfaceInvites(result.invites)
          navigate(
            `/workspace/${workspaceId}/project/${result.projectId}/brief`,
          )
          return
        } catch (error) {
          if (error instanceof CodeTakenError && attempt < 2) {
            allocated = await availableProjectCode(
              workspaceId,
              suggestCode(allocated.code),
            )
            continue
          }
          throw error
        }
      }
    } catch (error) {
      if (error instanceof PermissionError)
        setBanner(
          "You don't have permission to create projects in this workspace.",
        )
      else if (error instanceof CodeTakenError)
        setErrors({
          code: 'That code was just taken. Edit the code or try again.',
        })
      else
        setBanner(
          "Couldn't create the project. Check your connection and try again.",
        )
    } finally {
      flight.current = false
      setResolving(false)
    }
  }
  const setWorkspace = (id: string) => {
    setWorkspaceId(id)
    setLead(null)
    setErrors({})
    setBanner('')
  }
  const labelId = (key: string) => uid + '-' + key
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="project-modal-overlay" />
        <Dialog.Content
          className="lign-warm project-modal"
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            nameRef.current?.focus()
          }}
          onEscapeKeyDown={(e) => {
            e.preventDefault()
            close()
          }}
          onInteractOutside={(e) => {
            e.preventDefault()
            close()
          }}
        >
          <header className="project-modal-header">
            <div>
              <Dialog.Title>New project</Dialog.Title>
              <Dialog.Description>
                You'll write the brief next.
              </Dialog.Description>
            </div>
            <button
              type="button"
              aria-label="Close"
              className="project-modal-icon"
              onClick={close}
              disabled={busy}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <form noValidate onSubmit={submit}>
            <div className="project-modal-body">
              {banner && (
                <p className="project-modal-error" role="alert">
                  {banner}
                </p>
              )}
              {(orgWorkspaces.length > 1 || options.length > 1) && (
                <div className="project-modal-field">
                  <label htmlFor={labelId('workspace')}>Workspace</label>
                  <select
                    id={labelId('workspace')}
                    value={workspaceId}
                    disabled={busy}
                    onChange={(e) => setWorkspace(e.target.value)}
                  >
                    {!options.some((w) => w.id === workspaceId) && (
                      <option value={workspaceId}>
                        {workspace.data?.name ?? 'Current workspace'}
                      </option>
                    )}
                    {options.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="project-modal-field">
                <label htmlFor={labelId('name')}>Project name</label>
                <input
                  autoFocus
                  ref={nameRef}
                  id={labelId('name')}
                  required
                  placeholder="e.g. Northgate Flagship"
                  value={name}
                  disabled={busy}
                  maxLength={120}
                  aria-invalid={Boolean(errors.name)}
                  aria-describedby={
                    errors.name ? labelId('name-error') : undefined
                  }
                  onChange={(e) => {
                    setName(e.target.value)
                    clearError('name')
                  }}
                />
                {errors.name && (
                  <p
                    className="project-modal-error"
                    id={labelId('name-error')}
                    role="alert"
                  >
                    {errors.name}
                  </p>
                )}
                <div className="project-code-line">
                  <label htmlFor={editingCode ? labelId('code') : undefined}>
                    Code
                  </label>
                  {editingCode ? (
                    <input
                      autoFocus
                      ref={codeRef}
                      id={labelId('code')}
                      aria-label="Project code"
                      value={customCode ?? base}
                      maxLength={16}
                      disabled={busy}
                      aria-invalid={Boolean(errors.code)}
                      aria-describedby={
                        errors.code ? labelId('code-error') : undefined
                      }
                      onChange={(e) => {
                        setCustomCode(e.target.value.toUpperCase())
                        clearError('code')
                      }}
                      onBlur={() => {
                        setProbe(base)
                        if (CODE_RE.test(base)) setEditingCode(false)
                      }}
                    />
                  ) : (
                    <>
                      <span className="project-code-pill" aria-live="polite">
                        {code || '—'}
                      </span>
                      <button
                        type="button"
                        className="project-modal-text"
                        disabled={busy}
                        onClick={() => {
                          setEditingCode(true)
                          window.setTimeout(() => codeRef.current?.focus(), 0)
                        }}
                      >
                        Edit
                      </button>
                    </>
                  )}
                  {clash && <small>{clash}</small>}
                </div>
                {errors.code && (
                  <p
                    id={labelId('code-error')}
                    className="project-modal-error"
                    role="alert"
                  >
                    {errors.code}
                  </p>
                )}
              </div>
              <div className="project-modal-field">
                <label htmlFor={labelId('lead')}>Lead</label>
                <select
                  id={labelId('lead')}
                  value={effectiveLead}
                  disabled={busy || members.isLoading}
                  onChange={(e) => setLead(e.target.value || null)}
                >
                  {!me && (
                    <option value="">
                      {user?.user_metadata?.display_name ??
                        user?.email ??
                        'Current user'}{' '}
                      (you)
                    </option>
                  )}
                  {members.data?.map((m) => (
                    <option value={m.memberId} key={m.memberId}>
                      {m.name}
                      {m.userId === user?.id ? ' (you)' : ''}
                    </option>
                  ))}
                </select>
                {members.isError && (
                  <p className="project-modal-error" role="alert">
                    Could not load leads.{' '}
                    <button
                      type="button"
                      className="project-modal-text"
                      onClick={() => void members.refetch()}
                    >
                      Retry
                    </button>
                  </p>
                )}
              </div>
              <hr />
              <div className="project-modal-field">
                <div className="project-label-row">
                  <label htmlFor={labelId('emails')}>
                    Invite client to approve
                  </label>
                  <span>Optional</span>
                </div>
                <div className="project-email-control">
                  {emails.map((email) => (
                    <span className="project-email-chip" key={email}>
                      <span>{email}</span>
                      <button
                        type="button"
                        aria-label={'Remove ' + email}
                        disabled={busy}
                        onClick={() => {
                          setEmails((old) => old.filter((v) => v !== email))
                          clearError('email')
                        }}
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                  <input
                    ref={emailRef}
                    id={labelId('emails')}
                    type="text"
                    inputMode="email"
                    autoComplete="off"
                    placeholder="name@client.com"
                    value={emailDraft}
                    disabled={busy}
                    aria-invalid={Boolean(errors.email)}
                    aria-describedby={
                      errors.email
                        ? labelId('emails-error')
                        : labelId('emails-help')
                    }
                    onChange={(e) => {
                      const value = e.target.value
                      if (value.includes(',')) {
                        if (!commitEmails(value)) setEmailDraft(value)
                      } else {
                        setEmailDraft(value)
                        clearError('email')
                      }
                    }}
                    onPaste={(e) => {
                      const pasted = e.clipboardData.getData('text')
                      if (/[,;\s]/.test(pasted.trim())) {
                        e.preventDefault()
                        if (!commitEmails(emailDraft + pasted))
                          setEmailDraft(emailDraft + pasted)
                      }
                    }}
                    onKeyDown={(e) => {
                      if (
                        (e.key === 'Enter' || e.key === ',') &&
                        emailDraft.trim()
                      ) {
                        e.preventDefault()
                        commitEmails(emailDraft)
                      } else if (
                        e.key === 'Backspace' &&
                        !emailDraft &&
                        emails.length
                      )
                        setEmails((old) => old.slice(0, -1))
                    }}
                  />
                </div>
                {errors.email && (
                  <p
                    id={labelId('emails-error')}
                    role="alert"
                    className="project-modal-error"
                  >
                    {errors.email}
                  </p>
                )}
                <p className="project-modal-help" id={labelId('emails-help')}>
                  They'll be invited to review and approve releases. Sign-in is
                  required.
                </p>
              </div>
              <div>
                <button
                  type="button"
                  className="project-details-toggle"
                  aria-expanded={detailsOpen}
                  aria-controls={labelId('details')}
                  disabled={busy}
                  onClick={() => setDetailsOpen((v) => !v)}
                >
                  <ChevronDown
                    size={15}
                    aria-hidden="true"
                    style={{ rotate: detailsOpen ? '0deg' : '-90deg' }}
                  />
                  Client details
                </button>
                {detailsOpen && (
                  <div id={labelId('details')} className="project-client-grid">
                    {(
                      [
                        ['clientCompany', 'Company', 'text', 200],
                        ['clientContactName', 'Contact name', 'text', 200],
                        ['clientPhone', 'Phone', 'tel', 40],
                        ...(!emails.length
                          ? ([['clientEmail', 'Email', 'email', 254]] as const)
                          : []),
                      ] as const
                    ).map(([key, label, type, max]) => (
                      <div className="project-modal-field" key={key}>
                        <label htmlFor={labelId(key)}>{label}</label>
                        <input
                          id={labelId(key)}
                          type={type}
                          maxLength={max}
                          value={details[key]}
                          disabled={busy}
                          aria-invalid={
                            key === 'clientEmail' && Boolean(errors.contact)
                          }
                          onChange={(e) => {
                            setDetails((v) => ({ ...v, [key]: e.target.value }))
                            clearError('contact')
                          }}
                        />
                      </div>
                    ))}
                    {errors.contact && (
                      <p className="project-modal-error" role="alert">
                        {errors.contact}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
            <footer className="project-modal-footer">
              <button
                type="button"
                className="project-modal-text"
                onClick={close}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="project-modal-primary"
                disabled={!name.trim() || busy}
                aria-busy={busy}
              >
                {busy ? 'Creating…' : 'Create and write brief'}
              </button>
            </footer>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
function surfaceInvites(invites: CreatedInvite[]) {
  const external = invites.filter((i) => i.kind === 'stakeholder' && i.token)
  if (!external.length) return
  toast.info('Invitation links are also ready to share.', {
    duration: 20000,
    action: {
      label: external.length === 1 ? 'Copy link' : 'Copy links',
      onClick: () => {
        void navigator.clipboard?.writeText(
          external
            .map(
              (i) => `${i.email}: ${window.location.origin}/invite/${i.token}`,
            )
            .join('\n'),
        )
      },
    },
  })
}
