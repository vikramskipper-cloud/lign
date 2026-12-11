import { lazy, Suspense, useDeferredValue, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Plus, X } from 'lucide-react'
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
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/avatar'
import { Select, type SelectOption } from '@/ui/select'
import { useMyOrganizations } from '@/shell/orgQueries'
import { workspaceProjectCount } from './workspaceProjectCount'
import { InvitePicker } from '@/features/access/InvitePicker'
import { profileInitials } from '@/lib/profileInitials'
import { useCrmModule } from '@/features/crm/module'
import { formatEnquiryEstimate, suggestEnquiryProjectName } from '@/features/crm/enquiryPresentation'
import { crmError, crmRpc, useClientOptions, type Enquiry } from '@/features/crm/queries'
import '@/styles/auth-theme.css'
import './new-project.css'

const CreateClientModal = lazy(() =>
  import('@/features/crm/CreateClientModal').then(({ CreateClientModal }) => ({ default: CreateClientModal })),
)
const newClientOption = 'new-client'

interface Props {
  workspaceId: string
  workspaces?: WorkspaceRow[]
  enquiry?: Enquiry
  originClientName?: string
  initialClient?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onCancel?: () => void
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

function ProjectForm({ workspaceId: initialWorkspace, workspaces: provided, enquiry, originClientName, initialClient, onOpenChange, onCancel }: Props) {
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
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false)
  const org = useMyOrganizations().data?.find(({ id }) => id === organizationId)
  const defaultWorkspace = org?.defaultWorkspaceId ?? [...orgWorkspaces]
    .sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id))[0]?.id
  const workspaceCounts = useQueries({ queries: options.map(({ id }) =>
    workspaceProjectCount(user?.id, organizationId, id, workspaceMenuOpen)) })
  const members = useWorkspaceMemberOptions(workspaceId)
  const originMembers = useWorkspaceMemberOptions(enquiry?.assigned_member_id ? enquiry.workspace_id ?? undefined : undefined)
  const create = useCreateProject(workspaceId)

  const [name, setName] = useState('')
  const [showClient, setShowClient] = useState(false)
  const [clientId, setClientId] = useState(enquiry?.client_id ?? initialClient ?? '')
  const [clientSearch, setClientSearch] = useState('')
  const [creatingClient, setCreatingClient] = useState(false)
  const [clientName, setClientName] = useState('')
  const search = useDeferredValue(clientSearch.trim())
  const [briefScope, setBriefScope] = useState(enquiry?.requirements ?? '')
  const [briefTimeline, setBriefTimeline] = useState(enquiry?.timeline ?? '')
  const [briefBudget, setBriefBudget] = useState('')
  const [requestId] = useState(() => crypto.randomUUID())
  const clients = useClientOptions(workspaceId, true, search, !enquiry && (showClient || Boolean(clientId)) && canCrm, clientId || null)
  const enquiryClient = useQuery({
    queryKey: ['crm', user?.id, 'enquiry-existing-client', enquiry?.id, enquiry?.updated_at],
    enabled: Boolean(user && enquiry && canCrm),
    queryFn: () => crmRpc<{ id: string; name: string } | null>('crm_enquiry_existing_client', { p_enquiry: enquiry?.id }),
  })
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
  const intakeLabel = enquiry?.intake_project_type?.trim().toLowerCase()
  const historicalMatches = !enquiry?.project_type && intakeLabel
    ? optionsForBrief.filter(({ label }) => label.trim().toLowerCase() === intakeLabel)
    : []
  const requestedType = typeChoice ?? enquiry?.project_type ?? (historicalMatches.length === 1 ? historicalMatches[0].id : undefined)
  const type = optionsForBrief.find(({ id }) => id === requestedType)?.id ?? defaultId
  const estimate = enquiry ? formatEnquiryEstimate(enquiry.estimated_value, enquiry.currency) : null
  const enquiryBudget = enquiry?.budget?.trim()
  const discipline = optionsForBrief.find((entry) => entry.id === type)
  const nameSuggestion = enquiry ? suggestEnquiryProjectName(enquiry, typeChoice || requestedType ? discipline?.label : undefined) : ''
  const me = members.data?.find((member) => member.userId === user?.id)
  const assigneeUserId = originMembers.data?.find((member) => member.memberId === enquiry?.assigned_member_id)?.userId
  const enquiryLead = members.data?.find((member) =>
    member.memberId === enquiry?.assigned_member_id || member.userId === (enquiry?.assigned_user_id ?? assigneeUserId))
  const effectiveLead = lead ?? enquiryLead?.memberId ?? me?.memberId ?? ''
  const disabled = busy || Boolean(createdProjectId)
  const selectedClient = clients.data?.find(({ id }) => id === clientId)
  const clientLabel = selectedClient?.name ?? (clientName || (clientId === (enquiry?.client_id ?? initialClient) ? originClientName : undefined)) ?? 'Linked client'
  const shownClient = enquiry
    ? enquiryClient.data?.name ?? (enquiry.client_id ? originClientName ?? 'Linked client' : undefined)
    : clientId ? clientLabel : undefined
  const workspaceOptions = options.some(({ id }) => id === workspaceId)
    ? options : [{ id: workspaceId, name: initial.data?.name ?? 'Current workspace' }, ...options]
  const leadOptions: SelectOption[] = [
    ...(!me ? [{ value: '', label: `${profileName ?? user?.email ?? 'Current user'} (you)` }] : []),
    ...(members.data ?? []).map((member) => ({
      value: member.memberId,
      label: member.name + (member.userId === user?.id ? ' (you)' : ''),
      description: member.role === 'owner' ? 'Owner' : member.role === 'admin' ? 'Admin' : 'Member',
      icon: <Avatar className="project-lead-avatar" aria-hidden="true">
        {member.avatarUrl && <AvatarImage src={member.avatarUrl} alt="" />}
        <AvatarFallback>{profileInitials(member.name)}</AvatarFallback>
      </Avatar>,
    })),
  ]

  function chooseClient(id: string) {
    setClientSearch('')
    if (id === newClientOption) {
      setCreatingClient(true)
      return
    }
    setClientName(clients.data?.find((client) => client.id === id)?.name ?? '')
    setClientId(id)
  }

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
    } else if (onCancel) onCancel()
    else onOpenChange(false)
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
              const budget = briefBudget.trim()
              const briefCurrency = (budget === estimate ? enquiry?.currency : null) ?? studio.data?.regional.currency
              const document = newBriefDocument([type], studio.data?.questions, briefCurrency)
              const answers: Record<string, string> = {
                scope: briefScope.trim(),
                site_address: enquiry?.intake_location?.trim() ?? '',
                schedule: briefTimeline.trim(),
                budget,
              }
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
                toast.success('Project brief started', { action: {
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
    <>
    <Dialog open onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent
        size="md"
        className="lign-warm project-modal"
        dirty={!createdProjectId && Boolean(name || customCode !== null || typeChoice || lead || clientId !== (enquiry?.client_id ?? initialClient ?? '') ||
          briefScope !== (enquiry?.requirements ?? '') || briefTimeline !== (enquiry?.timeline ?? '') || briefBudget)}
        discardConfirmation={discardProject}
        dismissDisabled={busy}
        initialFocusRef={nameRef}
      >
        <DialogHeader>
          <DialogTitle>{enquiry ? 'Start project brief' : 'New project'}</DialogTitle>
          <DialogDescription>{enquiry ? 'Review what to carry into the draft Brief.' : "Start a project. You'll set up the brief next."}</DialogDescription>
        </DialogHeader>
        <form className="modal-form" onSubmit={submit}>
          <DialogBody>
          {enquiry && !shownClient && <p className="project-modal-note crm-origin">From enquiry · {originClientName || enquiry.company || enquiry.name}</p>}
            {banner && <p className="project-modal-error" role="alert">{banner}</p>}
            {(orgWorkspaces.length > 1 || options.length > 1) && (
              <div className="project-modal-field">
                <label htmlFor={labelId('workspace')}>Workspace</label>
                <Select id={labelId('workspace')} label="Workspace" className="project-modal-select"
                  value={workspaceId} disabled={disabled}
                  onOpenChange={setWorkspaceMenuOpen}
                  options={workspaceOptions.map(({ id, name }) => {
                    const count = workspaceCounts[options.findIndex((option) => option.id === id)]?.data
                    return {
                      value: id, label: name,
                      icon: <span className="project-client-tile" aria-hidden="true">{profileInitials(name).slice(0, 1)}</span>,
                      detail: <>
                        {id === defaultWorkspace && <span className="project-default-workspace">Default</span>}
                        {count != null && <span>{count} {count === 1 ? 'project' : 'projects'}</span>}
                      </>,
                    }
                  })}
                  onChange={(id) => {
                    setWorkspaceId(id)
                    setLead(null)
                    setCodeError('')
                    setBanner('')
                  }}
                />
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
              {!name.trim() && nameSuggestion && (
                <small>Suggested name: <button type="button" className="auth-link" disabled={disabled}
                  onClick={() => {
                    setName(nameSuggestion)
                    nameRef.current?.focus()
                  }}>{nameSuggestion}</button></small>
              )}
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
              <Select id={labelId('type')} label="Project type" className="project-modal-select"
                value={type} disabled={disabled} describedBy={labelId('type-help')}
                options={optionsForBrief.map(({ id, label, description }) => ({ value: id, label, description }))}
                onChange={setTypeChoice}
              />
              <p className="project-modal-help" id={labelId('type-help')}>Sets the brief's starting questions.</p>
            </div>
            <div className="project-modal-field">
              <label htmlFor={labelId('lead')}>Lead</label>
              <Select id={labelId('lead')} label="Lead" className="project-modal-select"
                value={effectiveLead} disabled={disabled || members.isLoading} options={leadOptions}
                onChange={(id) => setLead(id || null)}
              />
              {members.isError && (
                <p className="project-modal-error" role="alert">
                  Could not load leads.{' '}
                  <button type="button" className="project-modal-text" onClick={() => void members.refetch()}>Retry</button>
                </p>
              )}
            </div>
            {canCrm && (shownClient ? (
              <div className="project-client-chip">
                <span className="project-client-tile" aria-hidden="true">{profileInitials(shownClient)}</span>
                <span>{enquiry ? 'Client · ' + shownClient : shownClient}</span>
                {!enquiry && <button type="button" aria-label={`Unlink ${clientLabel}`}
                  disabled={disabled} onClick={() => { chooseClient(''); setShowClient(false) }}>
                  <X size={14} aria-hidden="true" />
                </button>}
              </div>
            ) : enquiry ? null : showClient ? (
              <div className="project-modal-field">
                <InvitePicker label="Client" hideLabel searchLabel="Search clients" placeholder="Search clients"
                  initiallyOpen value="" disabled={disabled}
                  choices={[
                    ...(clients.data ?? []).map(({ id, name, email }) => ({
                      id, name, context: email ?? undefined,
                      icon: <span className="project-client-tile" aria-hidden="true">{profileInitials(name)}</span>,
                    })),
                    { id: newClientOption, name: 'New client', icon: <Plus size={16} aria-hidden="true" /> },
                  ]}
                  onSearchChange={setClientSearch} onChange={chooseClient}
                />
                {clients.isError && <button type="button" className="project-modal-text" onClick={() => void clients.refetch()}>Could not load clients. Retry</button>}
              </div>
            ) : (
              <button type="button" className="project-modal-text project-link-client" disabled={disabled} onClick={() => setShowClient(true)}>
                <Plus size={14} aria-hidden="true" /> Link an existing client <span>(optional)</span>
              </button>
            ))}
            {enquiry && <>
              <div className="project-modal-field">
                <label htmlFor={labelId('scope')}>Scope in draft Brief</label>
                <textarea id={labelId('scope')} rows={3} maxLength={5000} value={briefScope} onChange={(event) => setBriefScope(event.target.value)} disabled={disabled} />
              </div>
              <div className="project-modal-field">
                <label htmlFor={labelId('timeline')}>Timing in draft Brief</label>
                <input id={labelId('timeline')} maxLength={200} value={briefTimeline} onChange={(event) => setBriefTimeline(event.target.value)} disabled={disabled} />
              </div>
              {(estimate || enquiryBudget) && <div className="project-modal-field">
                <label htmlFor={labelId('budget')}>Budget in draft Brief (optional)</label>
                <input id={labelId('budget')} maxLength={120} placeholder={estimate ?? enquiryBudget} value={briefBudget} onChange={(event) => setBriefBudget(event.target.value)} disabled={disabled} />
                {estimate && <button type="button" className="project-modal-text" disabled={disabled} onClick={() => setBriefBudget(estimate)}>Copy enquiry estimate ({estimate})</button>}
                {enquiryBudget && <button type="button" className="project-modal-text" disabled={disabled} onClick={() => setBriefBudget(enquiryBudget.slice(0, 120))}>Copy enquiry budget</button>}
              </div>}
            </>}
          </DialogBody>
          <DialogFooter>
            <button type="button" data-modal-cancel onClick={close} disabled={busy}>
              {createdProjectId ? 'Open brief' : 'Cancel'}
            </button>
            <button type="submit" disabled={!name.trim() || !discipline || busy || profile.isPending || studio.isPending || profile.isError || studio.isError || (!createdProjectId && members.isError)} aria-busy={busy}>
              {busy ? (createdProjectId ? 'Setting up brief…' : 'Creating…') : createdProjectId ? 'Retry brief setup' : enquiry ? 'Start project brief' : 'Create project'}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    {creatingClient && organizationId && <Suspense fallback={null}>
      <CreateClientModal org={organizationId} origin={{ kind: 'directory', workspace: workspaceId }}
        onClose={() => setCreatingClient(false)}
        onClient={(id) => { chooseClient(id); setCreatingClient(false) }}
      />
    </Suspense>}
    </>
  )
}
