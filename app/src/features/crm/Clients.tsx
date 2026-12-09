import { useDeferredValue, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { DialogClose, Modal, useConfirm } from '@/ui/dialog'
import { DropdownMenuItem } from '@/ui/dropdown-menu'
import { relative } from '@/lib/formatDate'
import { InvitePicker } from '@/features/access/InvitePicker'
import { Avatar, MoreActions, Segments } from './controls'
import { crmError, crmRpc, emptyCrmFilters, fetchCrmList, useCrmList, type Client, type ClientKind } from './queries'

export type ClientProject = { id: string; name: string; workspace_id: string; status: string }
export const isDone = (project: ClientProject) => ['closed', 'completed'].includes(project.status)

export function ClientActions({ client, admin, locked, edit, removed }: {
  client: Client; admin: boolean; locked?: boolean; edit: () => void; removed: (replacement?: string) => void
}) {
  const cache = useQueryClient()
  const confirm = useConfirm()
  const [merge, setMerge] = useState(false)
  const [targetSearch, setTargetSearch] = useState('')
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const clients = useCrmList(client.organization_id, 'clients', { ...emptyCrmFilters, search: useDeferredValue(targetSearch.trim()), enabled: merge })
  async function manage(action: 'merge' | 'delete') {
    if (!await confirm({
      title: action === 'merge' ? 'Merge clients?' : 'Delete client?',
      description: action === 'merge' ? 'Contacts, projects and enquiries move to the selected client.' : 'This permanently removes the client record.',
      confirmLabel: action === 'merge' ? 'Merge clients' : 'Delete client', tone: 'danger',
    })) return
    setBusy(true)
    try {
      await crmRpc('crm_manage_record', { p_org: client.organization_id, p_kind: 'client', p_id: client.id, p_action: action, p_target: target || null })
      removed(action === 'merge' ? target : undefined)
      await cache.invalidateQueries({ queryKey: ['crm'] })
      toast.success(action === 'merge' ? 'Clients merged' : 'Client deleted')
      setMerge(false)
    } catch (error) { toast.error(crmError(error, 'Could not update this client.')) }
    finally { setBusy(false) }
  }
  return <>
    <MoreActions label={'Actions for ' + client.name}>
      <DropdownMenuItem onSelect={edit}>Edit</DropdownMenuItem>
      {admin && <><DropdownMenuItem disabled={busy} onSelect={() => setMerge(true)}>Merge into…</DropdownMenuItem>
        <DropdownMenuItem disabled={busy || locked !== false} onSelect={() => void manage('delete')}>Delete{locked && ' · Reassign linked projects first'}</DropdownMenuItem></>}
    </MoreActions>
    {merge && <Modal size="sm" title="Merge into another client" onClose={() => setMerge(false)} dismissDisabled={busy}
      footer={<><DialogClose type="button" disabled={busy}>Cancel</DialogClose><button type="button" data-modal-primary disabled={!target || busy} onClick={() => void manage('merge')}>Merge clients</button></>}>
      <InvitePicker label="Client to keep" value={target} choices={(clients.data?.rows ?? []).filter((item) => item.id !== client.id).map((item) => ({ id: item.id, name: item.name }))}
        onChange={setTarget} onSearchChange={setTargetSearch} disabled={busy} />
    </Modal>}
  </>
}

const kinds = [{ label: 'All', value: 'all' }, { label: 'Companies', value: 'company' }, { label: 'Individuals', value: 'individual' }] as const

export function Clients({ org, admin, open, create, edit }: {
  org: string; admin: boolean; open: (id: string) => void; create: () => void; edit: (client: Client) => void
}) {
  const [kind, setKind] = useState<ClientKind | 'all'>('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const deferred = useDeferredValue(search.trim())
  const list = useQuery({
    queryKey: ['crm', org, 'client-list', deferred, kind, page],
    queryFn: async () => {
      if (kind === 'all') return fetchCrmList(org, 'clients', { ...emptyCrmFilters, search: deferred, page })
      const initial = await fetchCrmList(org, 'clients', { ...emptyCrmFilters, search: deferred })
      const batches = await Promise.all(Array.from({ length: Math.max(0, Math.ceil(initial.total / 25) - 1) }, (_, index) =>
        fetchCrmList(org, 'clients', { ...emptyCrmFilters, search: deferred, page: index + 1 })))
      const matches = [initial, ...batches].flatMap((batch) => batch.rows as Client[]).filter((row) => row.kind === kind)
      return { rows: matches.slice(page * 25, (page + 1) * 25), total: matches.length }
    },
  })
  const rows = (list.data?.rows ?? []) as Client[]
  const ids = rows.map((client) => client.id).sort()
  const metrics = useQuery({
    queryKey: ['crm', org, 'client-project-counts', ids], enabled: ids.length > 0,
    queryFn: async () => Object.fromEntries(await Promise.all(ids.map(async (id) => {
      const projects = await crmRpc<ClientProject[]>('crm_related_projects', { p_client: id })
      const finished = projects.filter(isDone).length
      const active = projects.filter((project) => project.status === 'active' || project.status === 'on_hold').length
      return [id, { active, finished, total: projects.length }]
    }))),
  })
  return <>
    <div className="crm-toolbar">
      <Segments label="Client type" value={kind} options={kinds} select={(next) => { setKind(next); setPage(0) }} />
      <input className="crm-search" aria-label="Search clients or contacts" type="search" placeholder="Search clients or contacts" value={search}
        onChange={(event) => { setSearch(event.target.value); setPage(0) }} />
    </div>
    {list.isPending ? <p role="status" className="crm-empty management-card">Loading clients…</p>
      : list.isError ? <p role="alert" className="crm-empty management-card">Could not load clients. <button type="button" className="auth-link" onClick={() => void list.refetch()}>Retry</button></p>
      : !rows.length ? <div className="crm-empty management-card">
        {deferred || kind !== 'all' ? <><h2>No clients match these filters</h2><button type="button" className="auth-link" onClick={() => { setSearch(''); setKind('all'); setPage(0) }}>Clear filters</button></>
          : <><h2>No clients yet</h2><p>Clients are created when you convert an enquiry or invite someone to a project.</p>
            <button type="button" className="management-button management-primary" onClick={create}>New client</button></>}
      </div> : <div className="management-card crm-grid-card">
        <div className="crm-grid crm-client-grid crm-grid-header" aria-hidden="true"><span>Client</span><span>Primary contact</span><span>Projects</span><span>Last activity</span><span /></div>
        {rows.map((row) => {
          const counts = metrics.data?.[row.id]
          return <div className="crm-grid crm-client-grid crm-click-row" key={row.id} onClick={() => open(row.id)}>
            <button type="button" className="crm-row-name crm-client-name" aria-label={row.name} onClick={(event) => { event.stopPropagation(); open(row.id) }}>
              <Avatar name={row.name} square={row.kind === 'company'} /><span><strong>{row.name}</strong><small>{row.kind === 'company' ? 'Company' : 'Individual'}</small></span>
            </button>
            <span className="crm-primary-contact">{row.contact_name || '—'}<small>{row.email}</small></span>
            <span className="crm-muted">{!counts ? '—' : counts.active + counts.finished ? counts.active + ' active · ' + counts.finished + ' done' : 'No projects'}</span>
            <span className="crm-muted">{relative(row.updated_at)}</span>
            <div onClick={(event) => event.stopPropagation()}>
              <ClientActions client={row} admin={admin} locked={counts ? Boolean(counts.total) : undefined} edit={() => edit(row)} removed={(id) => { if (id) open(id); else setPage(0) }} />
            </div>
          </div>
        })}
      </div>}
    {list.data && (list.data.total > 25 || page > 0) && <div className="crm-pagination">
      <button type="button" className="management-button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page + 1}</span><button type="button" className="management-button" disabled={(page + 1) * 25 >= list.data.total} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </>
}
