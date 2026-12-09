import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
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
import { useStudioPreferences } from '@/features/organization/preferences'
import { studioDisciplines, useOrganizationDesignProfile } from '@/features/organization/designProfile'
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
import { newBriefDocument } from '@/features/briefs/model'
import { useCrmModule } from '@/features/crm/module'
import { crmError, crmRpc, useClientOptions, type Enquiry } from '@/features/crm/queries'
import '@/styles/auth-theme.css'
import './new-project.css'

interface Props {
  workspaceId: string
  workspaces?: WorkspaceRow[]
  enquiry?: Enquiry
  originClientName?: string
  initialClient?: string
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

function ProjectForm({ workspaceId: initialWorkspace, workspaces: provided, enquiry, originClientName, initialClient, onOpenChange }: Props) {
  const { user } = useSession()
  const profileName = useProfileName()
  const navigate = useNavigate()
  const cache = useQueryClient()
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
  const studio = useStudioPreferences(organizationId)
  const module = useCrmModule(organizationId)
  const canCrm = module.data?.allowed === true
  const [workspaceId, setWorkspaceId] = useState(initialWorkspace)
  const members = useWorkspaceMemberOptions(workspaceId)
  const originMembers = useWorkspaceMemberOptions(enquiry?.assigned_member_id ? enquiry.workspace_id ?? undefined : undefined)
  const create = useCreateProject(workspaceId)

  const initialName = enquiry ? (enquiry.title || enquiry.name).slice(0, 120) : ''
  const [name, setName] = useState(initialName)
  const [showClient, setShowClient] = useState(Boolean(enquiry))
  const [clientId, setClientId] = useState(enquiry?.client_id ?? initialClient ?? '')
  const [clientSearch, setClientSearch] = useState(enquiry?.email ?? '')
  const [briefScope, setBriefScope] = useState(enquiry?.requirements ?? '')
  const [briefTimeline, setBriefTimeline] = useState(enquiry?.timeline ?? '')
  const [briefBudget, setBriefBudget] = useState('')
  const [requestId] = useState(() => crypto.randomUUID())
  const clients = useClientOptions(workspaceId, true, clientSearch.trim(), showClient && canCrm, clientId || null)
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
  const { active: optionsForBrief, defaultId } = studioDisciplines(profile.data)
  const requestedType = typeChoice ?? enquiry?.project_type
  const type = optionsForBrief.find(({ id }) => id === requestedType)?.id ?? defaultId
  const discipline = optionsForBrief.find((entry) => entry.id === type)
  const me = members.data?.find((member) => member.userId === user?.id)
  const assigneeUserId = originMembers.data?.find((member) => member.memberId === enquiry?.assigned_member_id)?.userId
  const enquiryLead = members.data?.find((member) =>
    member.memberId === enquiry?.assigned_member_id || member.userId === (enquiry?.assigned_user_id ?? assigneeUserId))
  const effectiveLead = lead ?? enquiryLead?.memberId ?? me?.memberId ?? ''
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
    if ((enquiry || initialClient) && !canCrm) { setBanner('CRM is turned off or unavailable for this studio.'); return }
    if (flight.current || !name.trim() || !discipline || profile.isPending || studio.isPending || profile.isError || studio.isError) return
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
            if (enquiry || (canCrm && clientId)) {
              const document = newBriefDocument([type], studio.data?.questions, studio.data?.regional.currency)
              const answers: Record<string, string> = { scope: briefScope.trim(), schedule: briefTimeline.trim(), budget: briefBudget.trim() }
              document.fields = document.fields.map((field) => ({ ...field, answer: answers[field.id] ?? field.answer }))
              const id = await crmRpc<string>('crm_create_project', {
                p_workspace: workspaceId, p_name: name.trim(), p_code: allocated.code,
                p_lead: effectiveLead && effectiveLead !== me?.memberId ? effectiveLead : null,
                p_client: clientId || null, p_enquiry: enquiry?.id ?? null, p_request: requestId,
                p_brief: document, p_expected: enquiry?.updated_at ?? null,
              }).catch((error) => {
                if (error?.code === '23505' && /PROJECT_CODE_TAKEN|projects_workspace_code_active_key/.test(error.message ?? '')) {
                  throw new CodeTakenError(null)
                }
                throw error
              })
              void Promise.all(['crm', 'workspace', 'project-portfolio', 'home', 'overview-hub', 'studio-overview']
                .map((key) => cache.invalidateQueries({ queryKey: [key] })))
              if (enquiry) {
                toast.success('Project created from enquiry', { action: {
                  label: 'Open project', onClick: () => navigate('/workspace/' + workspaceId + '/project/' + id + '/overview'),
                } })
              } else toast.success('Project created.')
              openBrief(id)
              return
            }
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
      const initialized = await initializeProjectBrief(projectId, type,
        newBriefDocument([type], studio.data?.questions, studio.data?.regional.currency))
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
        setBanner(crmError(error, "Couldn't create the project. Check your connection and try again."))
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
        dirty={!createdProjectId && Boolean(name !== initialName || customCode !== null || typeChoice || lead || clientId !== (enquiry?.client_id ?? initialClient ?? '') ||
          briefScope !== (enquiry?.requirements ?? '') || briefTimeline !== (enquiry?.timeline ?? '') || briefBudget)}
        discardConfirmation={discardProject}
        dismissDisabled={busy}
        initialFocusRef={nameRef}
      >
        <DialogHeader>
          <DialogTitle>{enquiry ? 'Convert to project' : 'New project'}</DialogTitle>
          <DialogDescription>{enquiry ? 'Choose a client and review what to copy into the draft Brief.' : 'Name the project, choose a starting brief and assign a lead.'}</DialogDescription>
        </DialogHeader>
        <form className="modal-form" onSubmit={submit}>
          <DialogBody>
          {enquiry && <p className="project-modal-note crm-origin">From enquiry · {originClientName || enquiry.company || enquiry.name}</p>}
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
                    setClientId('')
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
                {optionsForBrief.map((discipline) => (
                  <option key={discipline.id} value={discipline.id}>{discipline.label}</option>
                ))}
              </select>
              <p className="project-modal-help" id={labelId('type-help')}>
                {discipline ? discipline.description + '. ' : ''}
                You can add more design scopes in the Brief.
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
            {canCrm && !enquiry && !initialClient && !showClient && (
              <button type="button" className="project-modal-text" onClick={() => setShowClient(true)}>Link an existing client</button>
            )}
            {canCrm && !initialClient && showClient && (
              <div className="project-modal-field">
                <label htmlFor={labelId('client-search')}>Find a client</label>
                <input id={labelId('client-search')} value={clientSearch} onChange={(event) => setClientSearch(event.target.value)} disabled={disabled || Boolean(enquiry?.client_id)} />
                <label htmlFor={labelId('client')}>Client</label>
                <select id={labelId('client')} value={clientId} onChange={(event) => setClientId(event.target.value)} disabled={disabled || Boolean(enquiry?.client_id)}>
                  <option value="">{enquiry ? 'Create client from enquiry' : 'No client'}</option>
                  {clients.data?.map((client) => <option key={client.id} value={client.id}>{client.name}{client.email ? ' · ' + client.email : ''}</option>)}
                </select>
                {clients.isError && <button type="button" className="project-modal-text" onClick={() => void clients.refetch()}>Could not load clients. Retry</button>}
                {enquiry && !clientId && clients.data?.length ? <p className="project-modal-help">Check for an existing client before creating another record.</p> : null}
                {enquiry && <p className="project-modal-help">Linking a client won’t send an invitation.</p>}
              </div>
            )}
            {enquiry && <>
              <div className="project-modal-field">
                <label htmlFor={labelId('scope')}>Scope in draft Brief</label>
                <textarea id={labelId('scope')} rows={3} maxLength={5000} value={briefScope} onChange={(event) => setBriefScope(event.target.value)} disabled={disabled} />
              </div>
              <div className="project-modal-field">
                <label htmlFor={labelId('timeline')}>Timing in draft Brief</label>
                <input id={labelId('timeline')} maxLength={200} value={briefTimeline} onChange={(event) => setBriefTimeline(event.target.value)} disabled={disabled} />
              </div>
              {enquiry.budget && <div className="project-modal-field">
                <label htmlFor={labelId('budget')}>Budget in draft Brief (optional)</label>
                <input id={labelId('budget')} maxLength={120} placeholder={enquiry.budget} value={briefBudget} onChange={(event) => setBriefBudget(event.target.value)} disabled={disabled} />
                <button type="button" className="project-modal-text" disabled={disabled} onClick={() => setBriefBudget(enquiry.budget ?? '')}>Copy enquiry budget</button>
              </div>}
            </>}
            {!enquiry && <p className="project-modal-note">
              <UserRound size={16} aria-hidden="true" />
              Next, choose whether to write the brief yourself or ask your client to fill it in.
            </p>}
          </DialogBody>
          <DialogFooter>
            <button type="button" data-modal-cancel onClick={close} disabled={busy}>
              {createdProjectId ? 'Open brief' : 'Cancel'}
            </button>
            <button type="submit" disabled={!name.trim() || !discipline || busy || profile.isPending || studio.isPending || profile.isError || studio.isError || (!createdProjectId && members.isError)} aria-busy={busy}>
              {busy ? (createdProjectId ? 'Setting up brief…' : 'Creating…') : createdProjectId ? 'Retry brief setup' : 'Create project'}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
