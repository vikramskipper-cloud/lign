import { lazy, Suspense, useDeferredValue, useEffect, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { useManageableWorkspaces } from '@/features/oversight/homeQueries'
import { useWorkspaceMemberOptions } from '@/features/projects/newProject'
import { useNavigationContext } from '@/shell/navigationContext'
import { Drawer } from '@/ui/dialog'
import { CrmEditor } from './CrmEditor'
import { useCrmModule, isModuleEnabled } from './module'
import { useSaveCrmModule } from './ModuleSettings'
import { stages, useCrmList, type Client, type CrmTab, type Enquiry } from './queries'
import '@/features/organization/navigation.css'
import './crm.css'

const ConnectIntake = lazy(() => import('./ConnectIntake'))

function today() {
  const local = new Date()
  return [local.getFullYear(), String(local.getMonth() + 1).padStart(2, '0'), String(local.getDate()).padStart(2, '0')].join('-')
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
    return <Navigate replace to={`/crm/${tab === 'clients' ? 'clients' : 'enquiries'}?${next}`} />
  }
  if (scope.isLoading || (org && module.isPending)) return <p role="status">Loading CRM…</p>
  if (module.isError) return <p role="alert">Could not load CRM settings. <button onClick={() => void module.refetch()}>Retry</button></p>
  if (!module.data) return <h1>CRM access required</h1>
  if (!isModuleEnabled(module.data, 'crm')) return <div className="management-page">
    <h1>CRM is turned off for this studio</h1>
    {module.data.canManage && <button type="button" className="management-button" disabled={save.isPending}
      onClick={() => save.mutate({ enabled: true, access: module.data!.access })}>Turn on CRM</button>}
    {save.isError && <p role="alert">Could not turn on CRM.</p>}
  </div>
  if (!module.data.allowed) return <div className="management-page"><h1>CRM access required</h1></div>
  return <CrmPage key={org + ':' + section} tab={section} recordId={recordId} />
}

function CrmPage({ tab, recordId }: { tab: CrmTab; recordId?: string }) {
  const scope = useNavigationContext()
  const navigate = useNavigate()
  const { user } = useSession()
  const [params, setParams] = useSearchParams()
  const org = scope.organizationId ?? ''
  const workspaces = scope.workspaces.filter((item) => item.organization_id === org && item.status === 'active')
  const managedQuery = useManageableWorkspaces(org, workspaces)
  const managed = managedQuery.data ?? []
  const requestedWorkspace = params.get('workspace') ?? ''
  const workspace = workspaces.some((item) => item.id === requestedWorkspace) ? requestedWorkspace : ''
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [assignee, setAssignee] = useState('')
  const [due, setDue] = useState(false)
  const [page, setPage] = useState(0)
  const [create, setCreate] = useState(false)
  const [connect, setConnect] = useState(false)
  const selected = recordId ?? params.get('record') ?? ''
  useEffect(() => { setPage(0); setAssignee('') }, [workspace])
  const name = (id: string) => workspaces.find((item) => item.id === id)?.name ?? 'Workspace'
  const query = useCrmList(org, tab, {
    workspace, search: useDeferredValue(search.trim()), status: tab === 'enquiries' ? status : '',
    assignee: tab === 'enquiries' ? assignee : '', due: tab === 'enquiries' && due ? today() : null, page,
  })
  const members = useWorkspaceMemberOptions(workspace && managed.includes(workspace) && tab === 'enquiries' ? workspace : undefined)
  const record = useQuery({
    queryKey: ['crm', user?.id, org, tab, 'record', selected, workspaces.map((item) => item.id)],
    enabled: Boolean(selected && org),
    queryFn: async () => {
      const { data, error } = await supabase.from(tab === 'clients' ? 'crm_clients' : 'crm_enquiries')
        .select('*').eq('organization_id', org).eq('id', selected).maybeSingle()
      if (error) throw error
      return data as Enquiry | Client | null
    },
  })
  const initial = workspace || ''
  const close = () => {
    setCreate(false)
    if (selected) {
      const next = new URLSearchParams(params)
      next.delete('record')
      navigate(`/crm/${tab}?${next}`, { replace: true })
    }
  }
  const openRecord = (id: string, view: CrmTab) => {
    setCreate(false)
    const next = new URLSearchParams(params)
    next.delete('record')
    navigate(`/crm/${view}/${id}?${next}`)
  }
  const count = query.data?.total ?? 0

  return <div className="management-page crm-page">
    <header className="management-heading">
      <div><h1>{tab === 'clients' ? 'Clients' : 'Enquiries'}</h1><p>Track new enquiries and connect clients to projects.</p></div>
      <div className="crm-header-actions">
        {tab === 'enquiries' && managed.length > 0 && <button type="button" className="management-button" onClick={() => setConnect(true)}>Connect enquiry form</button>}
        <button type="button" className="management-button management-primary" onClick={() => setCreate(true)}>
          {tab === 'enquiries' ? '+ New enquiry' : '+ New client'}
        </button>
      </div>
    </header>
    <div>
      <div className="crm-toolbar">
        <label className="crm-search">
          <span className="sr-only">Search {tab}</span>
          <input type="search" placeholder={tab === 'clients' ? 'Search clients' : 'Search enquiries'} value={search}
            onChange={(event) => { setSearch(event.target.value); setPage(0) }} />
        </label>
      </div>
      <div>
        <div className="crm-toolbar crm-filters">
          {tab === 'enquiries' && workspaces.length > 1 && <label><span className="sr-only">Workspace</span>
            <select value={workspace} onChange={(event) => {
              const id = event.target.value
              setParams((previous) => {
                const next = new URLSearchParams(previous)
                if (id) next.set('workspace', id)
                else next.delete('workspace')
                return next
              }, { replace: true })
            }}><option value="">All workspaces</option>{workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
          </label>}
          {tab === 'enquiries' && <>
            <label><span className="sr-only">Stage</span><select value={status} onChange={(event) => { setStatus(event.target.value); setPage(0) }}>
              <option value="">All stages</option>{stages.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <label><span className="sr-only">Assigned to</span><select value={assignee} onChange={(event) => { setAssignee(event.target.value); setPage(0) }}>
              <option value="">All assignees</option><option value="mine">Assigned to me</option><option value="unassigned">Unassigned</option>
              {members.data?.map((member) => <option key={member.memberId} value={member.memberId}>{member.name}</option>)}
            </select></label>
            <label className="crm-due"><input type="checkbox" checked={due} onChange={(event) => { setDue(event.target.checked); setPage(0) }} /> Follow-ups due</label>
          </>}
        </div>
        <div className="management-card crm-table" aria-busy={query.isPending}>
          {query.isPending ? <p className="crm-empty" role="status">Loading {tab}…</p>
            : query.isError ? <p className="crm-empty" role="alert">Could not load {tab}. <button type="button" className="auth-link" onClick={() => void query.refetch()}>Retry</button></p>
            : !query.data?.rows.length ? <p className="crm-empty">{search || status || due || assignee ? 'Nothing matches these filters.' : tab === 'clients' ? 'No clients yet.' : 'No enquiries yet.'}</p>
            : <div className="management-table-scroll"><table className="management-table">
                <thead><tr><th>{tab === 'clients' ? 'Client' : 'Enquiry'}</th>{tab === 'enquiries' && workspaces.length > 1 && <th>Workspace</th>}
                  {tab === 'enquiries' ? <><th>Stage</th><th>Assigned to</th><th>Source</th><th>Follow-up</th></> : <><th>Type</th><th>Phone</th></>}
                </tr></thead>
                <tbody>{query.data.rows.map((row) => <tr key={row.id}>
                  <td><button type="button" className="crm-row-name" onClick={() => openRecord(row.id, tab)}>{'title' in row ? row.title : row.name}</button>
                    <span className="crm-row-contact">{row.email ?? row.phone}</span></td>
                  {tab === 'enquiries' && workspaces.length > 1 && <td>{row.workspace_id ? name(row.workspace_id) : 'Unassigned'}</td>}
                  {'status' in row ? <>
                    <td><span className="crm-stage" data-stage={row.status}>{stages.find(([value]) => value === row.status)?.[1]}</span></td>
                    <td>{row.assignee_name || (row.assigned_member_id ? 'Assigned' : 'Unassigned')}</td><td>{row.source}</td><td className={row.follow_up_on && row.follow_up_on <= today() && !['won', 'lost'].includes(row.status) ? 'crm-overdue' : ''}>
                      {row.follow_up_on ? new Date(row.follow_up_on + 'T00:00:00').toLocaleDateString() : '—'}
                    </td>
                  </> : <><td>{row.kind === 'company' ? 'Company' : 'Individual'}</td><td>{row.phone ?? '—'}</td></>}
                </tr>)}</tbody>
              </table></div>}
        </div>
        {(count > 25 || page > 0) && <div className="crm-pagination">
          <button className="management-button" disabled={page === 0} onClick={() => setPage((value) => value - 1)}>Previous</button>
          <span>Page {page + 1}</span>
          <button className="management-button" disabled={(page + 1) * 25 >= count} onClick={() => setPage((value) => value + 1)}>Next</button>
        </div>}
      </div>
    </div>
    {(create || (selected && record.data)) && <CrmEditor key={create ? 'new' : selected} tab={tab} record={create ? undefined : record.data ?? undefined}
      org={org} studioAdmin={scope.isAdmin} workspace={initial} options={workspaces} managed={managed} close={close} openRecord={openRecord} />}
    {selected && !record.data && !create && <Drawer width={460} title="CRM record" className="lign-warm" onClose={close}>
      <p role="status">{record.isPending ? 'Loading record…' : 'This record is unavailable.'}</p>
    </Drawer>}
    {connect && <Suspense fallback={null}>
      <ConnectIntake options={workspaces.filter((item) => managed.includes(item.id))} selectedWorkspace={workspace} close={() => setConnect(false)} />
    </Suspense>}
  </div>
}
