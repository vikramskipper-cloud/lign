import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { UserRound } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
} from '@/ui/dialog'
import { useSession } from '@/auth/SessionProvider'
import { useProfileName } from '@/auth/useProfileName'
import { useWorkspace, useWorkspaces, type WorkspaceRow } from '@/shell/queries'
import { useManageableWorkspaces } from '@/features/oversight/homeQueries'
import { persistLastWorkspace } from '@/shell/WorkspaceSwitcher'
import { currentDisciplines, DESIGN_DISCIPLINES } from '@/features/organization/disciplines'
import { useOrganizationDesignProfile } from '@/features/organization/designProfile'
import {
  CODE_RE,
  CodeTakenError,
  PermissionError,
  deriveCode,
  suggestCode,
  availableProjectCode,
  initializeProjectBrief,
  useSuggestedProjectCode,
  useCreateProject,
  useWorkspaceMemberOptions,
} from './newProject'
import '@/styles/auth-theme.css'
import './new-project.css'

interface Props {
  workspaceId: string
  workspaces?: WorkspaceRow[]
  open: boolean
  onOpenChange: (open: boolean) => void
}

const discardProject = {
  title: 'Discard this project?',
  description: 'Your project details will be lost.',
  confirmLabel: 'Discard project',
  tone: 'danger',
} as const

export function NewProjectDialog(props: Props) {
  return props.open ? <ProjectForm {...props} /> : null
}

function ProjectForm({ workspaceId: initialWorkspace, workspaces: provided, onOpenChange }: Props) {
  const { user } = useSession()
  const profileName = useProfileName()
  const navigate = useNavigate()
  const uid = useId()
  const initial = useWorkspace(initialWorkspace)
  const allWorkspaces = useWorkspaces()
  const organizationId = initial.data?.organization_id ?? provided?.[0]?.organization_id
  const orgWorkspaces = (allWorkspaces.data ?? []).filter(
    (workspace) => workspace.organization_id === organizationId && workspace.status === 'active',
  )
  const manageable = useManageableWorkspaces(provided ? undefined : organizationId, orgWorkspaces)
  const options = provided ?? orgWorkspaces.filter((workspace) => manageable.data?.includes(workspace.id))
  const profile = useOrganizationDesignProfile(organizationId)
  const [workspaceId, setWorkspaceId] = useState(initialWorkspace)
  const members = useWorkspaceMemberOptions(workspaceId)
  const create = useCreateProject(workspaceId)

  const [name, setName] = useState('')
  const [customCode, setCustomCode] = useState<string | null>(null)
  const [editingCode, setEditingCode] = useState(false)
  const [typeChoice, setTypeChoice] = useState<string | null>(null)
  const [lead, setLead] = useState<string | null>(null)
  const [codeError, setCodeError] = useState('')
  const [banner, setBanner] = useState('')
  const [busy, setBusy] = useState(false)
  const [createdProjectId, setCreatedProjectId] = useState<string>()
  const [probe, setProbe] = useState('')
  const nameRef = useRef<HTMLInputElement>(null)
  const flight = useRef(false)

  const base = (customCode ?? deriveCode(name)).trim().toUpperCase()
  useEffect(() => {
    const timer = window.setTimeout(() => setProbe(base), 300)
    return () => window.clearTimeout(timer)
  }, [base])
  const suggested = useSuggestedProjectCode(workspaceId, probe)
  const code = probe === base ? suggested.data?.code ?? base : base
  const type = typeChoice ?? currentDisciplines(profile.data?.disciplines)[0] ?? ''
  const discipline = DESIGN_DISCIPLINES.find((entry) => entry.id === type)
  const me = members.data?.find((member) => member.userId === user?.id)
  const effectiveLead = lead ?? me?.memberId ?? ''
  const disabled = busy || Boolean(createdProjectId)

  const openBrief = (id: string) => {
    persistLastWorkspace(workspaceId)
    onOpenChange(false)
    navigate(`/workspace/${workspaceId}/project/${id}/brief`)
  }
  const close = () => {
    if (flight.current) return
    if (createdProjectId) {
      toast.info('Choose the starting questions in the Brief.')
      openBrief(createdProjectId)
    } else onOpenChange(false)
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (flight.current || !name.trim() || !type) return
    if (!CODE_RE.test(base)) {
      setCodeError('Use up to 16 letters, digits or dashes, starting with a letter or digit.')
      setEditingCode(true)
      return
    }
    if (!createdProjectId && members.isError) return

    flight.current = true
    setBusy(true)
    setBanner('')
    let projectId = createdProjectId
    try {
      if (!projectId) {
        let allocated = await availableProjectCode(workspaceId, base)
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const result = await create.mutateAsync({
              name: name.trim(),
              code: allocated.code,
              description: null,
              leadMemberId: effectiveLead && effectiveLead !== me?.memberId ? effectiveLead : null,
              clientEmails: [],
              clientCompany: '',
              clientContactName: '',
              clientEmail: '',
              clientPhone: '',
            })
            projectId = result.projectId
            setCreatedProjectId(projectId)
            break
          } catch (error) {
            if (!(error instanceof CodeTakenError) || attempt === 2) throw error
            allocated = await availableProjectCode(workspaceId, suggestCode(allocated.code))
          }
        }
      }
      if (!projectId) return
      const initialized = await initializeProjectBrief(projectId, type)
      toast.success('Project created.')
      if (!initialized) toast.info('The Brief already has a saved draft.')
      openBrief(projectId)
    } catch (error) {
      if (projectId) {
        setBanner('Project created. The starting questions could not be saved. Retry or open the Brief to choose them there.')
      } else if (error instanceof PermissionError) {
        setBanner("You don't have permission to create projects in this workspace.")
      } else if (error instanceof CodeTakenError) {
        setCodeError('That code was just taken. Edit the code or try again.')
      } else {
        setBanner("Couldn't create the project. Check your connection and try again.")
      }
    } finally {
      flight.current = false
      setBusy(false)
    }
  }

  const labelId = (key: string) => uid + '-' + key
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent
        size="md"
        className="lign-warm project-modal"
        dirty={!createdProjectId && Boolean(name || customCode !== null)}
        discardConfirmation={discardProject}
        dismissDisabled={busy}
        initialFocusRef={nameRef}
      >
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>A name, a type and a lead is all you need to start.</DialogDescription>
        </DialogHeader>
        <form className="modal-form" onSubmit={submit}>
          <DialogBody>
            {banner && <p className="project-modal-error" role="alert">{banner}</p>}
            {(orgWorkspaces.length > 1 || options.length > 1) && (
              <div className="project-modal-field">
                <label htmlFor={labelId('workspace')}>Workspace</label>
                <select
                  id={labelId('workspace')}
                  value={workspaceId}
                  disabled={disabled}
                  onChange={(event) => {
                    setWorkspaceId(event.target.value)
                    setLead(null)
                    setCodeError('')
                    setBanner('')
                  }}
                >
                  {!options.some((workspace) => workspace.id === workspaceId) && (
                    <option value={workspaceId}>{initial.data?.name ?? 'Current workspace'}</option>
                  )}
                  {options.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
                </select>
              </div>
            )}
            <div className="project-modal-field">
              <label htmlFor={labelId('name')}>Project name</label>
              <input
                ref={nameRef}
                id={labelId('name')}
                required
                placeholder="e.g. Northgate Flagship"
                value={name}
                disabled={disabled}
                maxLength={120}
                onChange={(event) => {
                  setName(event.target.value)
                  setCodeError('')
                }}
              />
              {name.trim() && (
                <div className="project-code-line">
                  {editingCode ? (
                    <>
                      <label htmlFor={labelId('code')}>Code</label>
                      <input
                        autoFocus
                        id={labelId('code')}
                        aria-label="Project code"
                        value={customCode ?? base}
                        maxLength={16}
                        disabled={disabled}
                        aria-invalid={Boolean(codeError)}
                        aria-describedby={codeError ? labelId('code-error') : undefined}
                        onChange={(event) => {
                          setCustomCode(event.target.value.toUpperCase())
                          setCodeError('')
                        }}
                        onBlur={() => {
                          setProbe(base)
                          if (CODE_RE.test(base)) setEditingCode(false)
                        }}
                      />
                    </>
                  ) : (
                    <>
                      <span>Code</span>
                      <span className="project-code-pill" aria-live="polite">{code || '—'}</span>
                      <button type="button" className="project-modal-text" disabled={disabled} onClick={() => setEditingCode(true)}>Edit</button>
                    </>
                  )}
                  {code && code !== base && <small>{base} is taken</small>}
                </div>
              )}
              {codeError && <p id={labelId('code-error')} className="project-modal-error" role="alert">{codeError}</p>}
            </div>
            <div className="project-modal-field">
              <label htmlFor={labelId('type')}>Project type</label>
              <select
                id={labelId('type')}
                required
                value={type}
                disabled={disabled}
                aria-describedby={labelId('type-help')}
                onChange={(event) => setTypeChoice(event.target.value)}
              >
                <option value="" disabled>Select a project type</option>
                {DESIGN_DISCIPLINES.map((discipline) => (
                  <option key={discipline.id} value={discipline.id}>{discipline.label}</option>
                ))}
              </select>
              <p className="project-modal-help" id={labelId('type-help')}>
                {discipline ? discipline.description + '. ' : ''}
                Sets the starting questions in the brief. You can change them later.
              </p>
            </div>
            <div className="project-modal-field">
              <label htmlFor={labelId('lead')}>Lead</label>
              <select
                id={labelId('lead')}
                value={effectiveLead}
                disabled={disabled || members.isLoading}
                onChange={(event) => setLead(event.target.value || null)}
              >
                {!me && <option value="">{profileName ?? user?.email ?? 'Current user'} (you)</option>}
                {members.data?.map((member) => (
                  <option value={member.memberId} key={member.memberId}>
                    {member.name}{member.userId === user?.id ? ' (you)' : ''}
                  </option>
                ))}
              </select>
              {members.isError && (
                <p className="project-modal-error" role="alert">
                  Could not load leads.{' '}
                  <button type="button" className="project-modal-text" onClick={() => void members.refetch()}>Retry</button>
                </p>
              )}
            </div>
            <p className="project-modal-note">
              <UserRound size={16} aria-hidden="true" />
              Next, choose whether to write the brief yourself or ask your client to fill it in.
            </p>
          </DialogBody>
          <DialogFooter>
            <button type="button" data-modal-cancel onClick={close} disabled={busy}>
              {createdProjectId ? 'Open brief' : 'Cancel'}
            </button>
            <button type="submit" disabled={!name.trim() || !type || busy || (!createdProjectId && members.isError)} aria-busy={busy}>
              {busy ? (createdProjectId ? 'Setting up brief…' : 'Creating…') : createdProjectId ? 'Retry brief setup' : 'Create project'}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
