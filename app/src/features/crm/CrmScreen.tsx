import { lazy, Suspense, useCallback, useState } from 'react'
import { BriefcaseBusiness, Plus } from 'lucide-react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { useManageableWorkspaces } from '@/features/oversight/homeQueries'
import { useNavigationContext } from '@/shell/navigationContext'
import { useProjectWorkspace } from '@/features/projects/projectWorkspace'
import { DropdownMenuItem } from '@/ui/dropdown-menu'
import { Drawer, useCopyLinkDialog } from '@/ui/dialog'
import { PageSummary } from '@/ui/PageSummary'
import { toast } from 'sonner'
import { MoreActions } from './controls'
import { useWebsiteForm, websiteFormLink } from './intakeQueries'
import { formatCompactEnquiryValue, useEnquiryToday, useFollowUps, useOpenEnquirySummary } from './enquiryPresentation'
import { useScopedClientList } from './clientList'
import { CrmEditor } from './CrmEditor'
import { CreateClientModal } from './CreateClientModal'
import { Enquiries } from './Enquiries'
import { EnquiryDrawer } from './EnquiryDrawer'
import { Clients } from './Clients'
import { ClientRelationships } from './ClientRelationships'
import { useCrmModule, isModuleEnabled } from './module'
import { useSaveCrmModule } from './ModuleSettings'
import { emptyCrmFilters, fetchCrmList, type Client, type CrmTab, type Enquiry } from './queries'
import '@/features/organization/navigation.css'
import './crm.css'

const WebsiteFormSettings = lazy(() => import('./WebsiteFormSettings'))
const NewEnquiryModal = lazy(() => import('./NewEnquiryModal').then((module) => ({ default: module.NewEnquiryModal })))
const NewProject = lazy(() => import('@/features/projects/NewProjectDialog').then((module) => ({ default: module.NewProjectDialog })))

function EnquirySummary({ org, workspace, liveFormPath }: { org: string; workspace: string; liveFormPath?: string }) {
  const { user } = useSession()
  const { data: summary } = useOpenEnquirySummary(org, workspace)
  const today = useEnquiryToday(org)
  const { data: due } = useFollowUps(org, today, workspace)
  const { data: closed } = useQuery({
    queryKey: ['crm', user?.id, org, 'closed-summary', workspace],
    enabled: Boolean(user && summary?.open === 0),
    queryFn: async () => {
      const [won, lost] = await Promise.all((['won', 'lost'] as const).map((status) =>
        fetchCrmList(org, 'enquiries', { ...emptyCrmFilters, workspace, status })))
      return { won: won.total, wonValue: won.values?.map(formatCompactEnquiryValue).join(' / '), lost: lost.total }
    },
  })
  const open = summary?.open ?? 0
  const closedParts = open === 0 && closed ? [
    closed.won > 0 ? `${closed.won} won` : null,
    closed.wonValue || null,
    closed.lost > 0 ? `${closed.lost} lost` : null,
  ] : []
  return <PageSummary parts={[
    open > 0 ? `${open} open` : null,
    open > 0 && due != null ? <span className={due > 0 ? 'crm-summary-attention' : undefined}>{due} follow-ups due</span> : null,
    summary?.pipeline ? `${summary.pipeline} in pipeline` : null,
    ...closedParts,
    liveFormPath ? <Link className="crm-form-connected" to={liveFormPath} aria-label="Website form live">Form live</Link> : null,
  ]} />
}

function ClientSummary({ org, workspace }: { org: string; workspace: string }) {
  const { scoped } = useScopedClientList(org, workspace)
  if (!scoped.length) return null
  const working = scoped.filter((row) => workspace ? row.inProgressWorkspaceIds.includes(workspace) : row.inProgress > 0).length
  return <PageSummary parts={[
    `${scoped.length} ${scoped.length === 1 ? 'client' : 'clients'}`,
    `${working} with work in progress`,
  ]} />
}

export function Component() {
  const scope = useNavigationContext()
  const org = scope.organizationId ?? ''
  const { section, recordId } = useParams()
  const [params] = useSearchParams()
  const module = useCrmModule(org || undefined)
  const save = useSaveCrmModule(org)
  if (section !== 'clients' && section !== 'enquiries') {
    const next = new URLSearchParams(params)
    const tab = next.get('view') ?? next.get('tab')
    next.delete('tab')
    next.delete('view')
    return <Navigate replace to={'/crm/' + (tab === 'clients' ? 'clients' : 'enquiries') + '?' + next} />
  }
  if (scope.isLoading || (org && module.isPending)) return <p role="status">Loading CRM…</p>
  if (module.isError) return <p role="alert">Could not load CRM settings. <button type="button" onClick={() => void module.refetch()}>Retry</button></p>
  if (!module.data) return <h1>CRM access required</h1>
  if (!isModuleEnabled(module.data, 'crm')) return <div className="management-page crm-off">
    <div className="management-card crm-empty">
      <span className="crm-empty-icon"><BriefcaseBusiness size={20} /></span>
      <h1>CRM is turned off</h1>
      <p>Enquiries and client records are hidden for this studio.</p>
      {module.data.canManage ? <button type="button" className="management-button management-primary" disabled={save.isPending}
        onClick={() => { if (module.data) save.mutate({ enabled: true, access: module.data.access }) }}>Turn on CRM</button> : <p>Ask an owner to turn it on.</p>}
      {save.isError && <p role="alert">Could not turn on CRM.</p>}
    </div>
  </div>
  if (!module.data.allowed) return <div className="management-page"><h1>CRM access required</h1></div>
  return <CrmPage key={org + ':' + section} tab={section} recordId={recordId} />
}

function CrmPage({ tab, recordId }: { tab: CrmTab; recordId?: string }) {
  const scope = useNavigationContext()
  const navigate = useNavigate()
  const { user } = useSession()
  const [params] = useSearchParams()
  const org = scope.organizationId ?? ''
  const workspaces = scope.workspaces.filter((item) => item.organization_id === org && item.status === 'active')
  const managed = useManageableWorkspaces(org, workspaces).data ?? []
  const showCopy = useCopyLinkDialog()
  const requestedWorkspace = params.get('workspace') ?? params.get('ws') ?? ''
  const workspace = workspaces.some((item) => item.id === requestedWorkspace) ? requestedWorkspace : ''
  const projectWorkspace = useProjectWorkspace(org, workspaces.filter(({ id }) => managed.includes(id)), workspace)
  const [creatingClient, setCreatingClient] = useState(false)
  const [editor, setEditor] = useState<Client>()
  const [newEnquiry, setNewEnquiry] = useState<{ client?: Client }>()
  const [highlightEnquiry, setHighlightEnquiry] = useState('')
  const [convertingEnquiry, setConvertingEnquiry] = useState<string>()
  const cache = useQueryClient()
  const clearHighlight = useCallback((id: string) => setHighlightEnquiry((current) => current === id ? '' : current), [])
  const formPage = tab === 'enquiries' && recordId === 'form'
  const fullEnquiry = tab === 'enquiries' && Boolean(recordId) && !formPage && params.get('layout') === 'full'
  const form = useWebsiteForm(tab === 'enquiries' ? org : undefined)
  const enquiries = useQuery({
    queryKey: ['crm', user?.id, org, 'enquiry-exists'],
    enabled: Boolean(user && org) && tab === 'enquiries' && !formPage,
    queryFn: () => fetchCrmList(org, 'enquiries', emptyCrmFilters),
  })
  const [project, setProject] = useState(false)
  const selected = formPage ? '' : recordId ?? params.get('record') ?? ''
  const record = useQuery({
    queryKey: ['crm', user?.id, org, tab, 'record', selected],
    enabled: Boolean(selected && org),
    queryFn: async () => {
      const { data, error } = await supabase.from(tab === 'clients' ? 'crm_clients' : 'crm_enquiries')
        .select('*').eq('organization_id', org).eq('id', selected).maybeSingle()
      if (error) throw error
      return data as Enquiry | Client | null
    },
  })
  function route(view: CrmTab, id?: string, replace = false) {
    const next = new URLSearchParams(params)
    next.delete('record')
    next.delete('layout')
    if (view === 'enquiries' && tab === 'clients') {
      next.delete('type')
      next.delete('sort')
    }
    navigate('/crm/' + view + (id ? '/' + id : '') + '?' + next, { replace })
  }
  function expandEnquiry(id: string) {
    const next = new URLSearchParams(params)
    next.delete('record')
    next.set('layout', 'full')
    navigate('/crm/enquiries/' + id + '?' + next)
  }
  const close = () => { setConvertingEnquiry(undefined); route(tab, undefined, true) }
  const openRecord = (id: string, view: CrmTab) => { setEditor(undefined); route(view, id) }
  const create = () => { if (tab === 'clients') setCreatingClient(true); else setNewEnquiry({}) }
  const createClientEnquiry = (client: Client) => setNewEnquiry({ client })
  function enquirySaved(id: string, another: boolean, beforeOpen?: () => Promise<boolean>) {
    void cache.invalidateQueries({ queryKey: ['crm'] })
    setHighlightEnquiry(id)
    if (!another) {
      setNewEnquiry(undefined)
      if (tab !== 'enquiries' || selected) route('enquiries')
    }
    toast.success('Enquiry added', { action: { label: 'Open', onClick: async () => {
      if (beforeOpen && !await beforeOpen()) return
      setNewEnquiry(undefined)
      openRecord(id, 'enquiries')
    } } })
  }
  const clientListParams = new URLSearchParams(params)
  clientListParams.delete('record')
  const backToClients = '/crm/clients?' + clientListParams
  const enquiryParams = new URLSearchParams(params)
  enquiryParams.delete('record')
  if (org) enquiryParams.set('org', org)
  const formPath = '/crm/enquiries/form?' + enquiryParams
  const formUrl = form.data?.token ? websiteFormLink(form.data.token) : ''
  const openForm = managed.length ? () => navigate(formPath) : undefined
  const showFormSetup = Boolean(openForm && form.isSuccess && (enquiries.data?.total ?? 0) > 0)
  async function copyForm() {
    if (!formUrl) return
    try { await navigator.clipboard.writeText(formUrl); toast.success('Form link copied') }
    catch { showCopy(formUrl) }
  }
  if (formPage) return <Suspense fallback={<p role="status">Loading form settings…</p>}>
    <WebsiteFormSettings org={org} workspaces={workspaces.filter(({ id }) => managed.includes(id))} back={'/crm/enquiries?' + enquiryParams} />
  </Suspense>
  const client = record.data && 'kind' in record.data ? record.data : undefined
  const enquiry = record.data && 'status' in record.data ? record.data : undefined

  return <div className="management-page crm-page">
    {client ? <ClientRelationships key={client.id} client={client} options={workspaces} openRecord={openRecord}
      admin={scope.isAdmin} backToClients={backToClients} edit={() => setEditor(client)} removed={(id) => route(tab, id, true)}
      newEnquiry={() => createClientEnquiry(client)} newProject={projectWorkspace ? () => setProject(true) : undefined} /> : !fullEnquiry && <>
      <header className="management-heading">
        <div><h1>{tab === 'clients' ? 'Clients' : 'Enquiries'}</h1>
          {tab === 'clients'
            ? <ClientSummary org={org} workspace={workspace} />
            : <EnquirySummary org={org} workspace={workspace} liveFormPath={formUrl ? formPath : undefined} />}
        </div>
        <div className="crm-header-actions">
          <button type="button" className="management-button management-primary" onClick={create}><Plus size={16} aria-hidden="true" />
            {tab === 'enquiries' ? 'New enquiry' : 'New client'}
          </button>
          {tab === 'enquiries' && (formUrl || showFormSetup) && <MoreActions label="Enquiry actions">
            <DropdownMenuItem onSelect={() => navigate(formPath)}>{formUrl ? 'Enquiry form settings' : 'Connect enquiry form'}</DropdownMenuItem>
            {formUrl && <DropdownMenuItem onSelect={() => void copyForm()}>Copy form link</DropdownMenuItem>}
          </MoreActions>}
        </div>
      </header>
      {tab === 'enquiries' ? <Enquiries org={org} workspace={workspace} all={enquiries} highlighted={highlightEnquiry} clearHighlight={clearHighlight} create={create} connect={openForm} formConnected={Boolean(formUrl)}
        open={(id) => { setConvertingEnquiry(undefined); route(tab, id) }}
        convert={projectWorkspace ? (id) => { setConvertingEnquiry(id); route(tab, id) } : undefined} />
        : <Clients org={org} admin={scope.isAdmin} workspaces={workspaces} workspace={workspace} create={create} newEnquiry={createClientEnquiry} open={(id) => route(tab, id)} edit={(row) => setEditor(row)} />}
    </>}
    {enquiry && <EnquiryDrawer key={enquiry.id} enquiry={enquiry} org={org} workspaces={workspaces} workspace={workspace} managed={managed}
      convertInitially={convertingEnquiry === enquiry.id && Boolean(projectWorkspace)}
      admin={scope.isAdmin} close={close} fullPage={fullEnquiry} expand={() => expandEnquiry(enquiry.id)} />}
    {selected && !record.data && <Drawer width={460} title="CRM record" className="lign-warm" onClose={close}>
      {record.isError ? <p role="alert">
        Couldn’t load this {tab === 'enquiries' ? 'enquiry' : 'client'}.{' '}
        <button type="button" className="auth-link" onClick={() => void record.refetch()}>Retry</button>
      </p> : <p role="status">{record.isPending ? 'Loading record…'
        : tab === 'enquiries' ? 'This enquiry was merged or removed.' : 'This record is unavailable.'}</p>}
    </Drawer>}
    {creatingClient && <CreateClientModal org={org} origin={{ kind: 'directory', workspace }}
      onClose={() => setCreatingClient(false)} onClient={(id) => { setCreatingClient(false); route('clients', id) }} />}
    {editor && <CrmEditor client={editor} close={() => setEditor(undefined)} saved={(id) => openRecord(id, 'clients')} />}
    {newEnquiry && <Suspense fallback={null}>
      <NewEnquiryModal org={org} workspaces={workspaces} forClient={newEnquiry.client} close={() => setNewEnquiry(undefined)} saved={enquirySaved} />
    </Suspense>}
    {client && project && projectWorkspace && <Suspense fallback={null}><NewProject open workspaceId={projectWorkspace} initialClient={client.id} originClientName={client.name} onOpenChange={setProject} /></Suspense>}
  </div>
}
