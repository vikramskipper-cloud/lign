import { useDeferredValue, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { SlidersHorizontal } from 'lucide-react'
import * as Popover from '@radix-ui/react-popover'
import { toast } from 'sonner'
import { DialogClose, Modal, useConfirm } from '@/ui/dialog'
import { DropdownMenuItem } from '@/ui/dropdown-menu'
import { absolute } from '@/lib/formatDate'
import { InvitePicker } from '@/features/access/InvitePicker'
import { Avatar, CrmSelect, MoreActions, Segments } from './controls'
import { crmError, crmRpc, emptyCrmFilters, useCrmList, type Client, type ClientKind } from './queries'

import { clientMatches, orderClients, shortActivityTime, useClientList, type ClientSort, type ClientStatus } from './clientList'
import type { WorkspaceRow } from '@/shell/queries'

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

const segments = [
  { label: 'All', value: 'all' },
  { label: 'Active', value: 'active' },
  { label: 'Prospects', value: 'prospect' },
  { label: 'Past', value: 'past' },
] as const
type ClientSegment = (typeof segments)[number]['value']
const clientTypes = [{ label: 'All types', value: 'all' }, { label: 'Company', value: 'company' }, { label: 'Individual', value: 'individual' }] as const
const sortOptions = [
  { label: 'Last activity ↓', value: 'activity' },
  { label: 'Name A–Z', value: 'name' },
  { label: 'Most projects', value: 'projects' },
] as const
const statusNames: Record<ClientStatus, string> = { active: 'Active', prospect: 'Prospect', past: 'Past', new: 'New' }
const emptySegment = { all: 'No clients match these filters.', active: 'No active clients.', prospect: 'No prospective clients.', past: 'No past clients.' }
const pageSize = 25

export function Clients({ org, admin, open, edit, workspaces, workspace, setWorkspace }: {
  org: string; admin: boolean; open: (id: string) => void; edit: (client: Client) => void
  workspaces: WorkspaceRow[]; workspace: string; setWorkspace: (workspace: string) => void
}) {
  const [segment, setSegment] = useState<ClientSegment>('all')
  const [kind, setKind] = useState<ClientKind | 'all'>('all')
  const [sort, setSort] = useState<ClientSort>('activity')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const deferred = useDeferredValue(search.trim())
  const list = useClientList(org)
  const counts = { all: 0, active: 0, prospect: 0, past: 0, new: 0 }
  const filtered = (list.data ?? []).filter((row) => {
    if ((kind !== 'all' && row.client.kind !== kind) || (workspace && !row.workspaceIds.includes(workspace)) || !clientMatches(row, deferred)) return false
    counts.all++
    counts[row.status]++
    return segment === 'all' || row.status === segment
  })
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1))
  const rows = filtered.sort((a, b) => orderClients(a, b, sort)).slice(currentPage * pageSize, (currentPage + 1) * pageSize)
  const filterCount = Number(kind !== 'all') + Number(Boolean(workspace))
  const clearFilters = () => { setKind('all'); setWorkspace(''); setPage(0) }
  function clear() { clearFilters(); setSegment('all'); setSearch('') }

  return <>
    <div className="crm-toolbar crm-client-toolbar">
      <Segments label="Client status" value={segment} select={(next) => { setSegment(next); setPage(0) }}
        options={segments.map((option) => ({ ...option, count: counts[option.value] || undefined }))} />
      <div className="crm-tools">
        <input className="crm-search crm-client-search" aria-label="Search clients or contacts" type="search" placeholder="Search clients or contacts" value={search}
          onChange={(event) => { setSearch(event.target.value); setPage(0) }} />
        <Popover.Root>
          <Popover.Trigger asChild><button type="button" className="management-button crm-filter" data-filtered={filterCount > 0}>
            <SlidersHorizontal size={14} aria-hidden="true" />Filter{filterCount ? ' · ' + filterCount : ''}
          </button></Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className="lign-warm shell-menu crm-filter-panel" align="end" sideOffset={6} collisionPadding={12}>
              <div className="crm-field"><span>Type</span><CrmSelect label="Client type" value={kind} options={clientTypes}
                onChange={(next) => { setKind(next); setPage(0) }} /></div>
              {workspaces.length > 0 && <div className="crm-field"><span>Workspace</span><CrmSelect label="Workspace" value={workspace}
                options={[{ value: '', label: 'All workspaces' }, ...workspaces.map((item) => ({ value: item.id, label: item.name }))]}
                onChange={(next) => { setWorkspace(next); setPage(0) }} /></div>}
              {filterCount > 0 && <button type="button" className="auth-link" onClick={clearFilters}>Clear filters</button>}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        <CrmSelect label="Sort clients" value={sort} options={sortOptions} className="crm-select crm-client-sort"
          onChange={(value) => { setSort(value); setPage(0) }} />
      </div>
    </div>
    {list.isPending ? <p role="status" className="crm-empty management-card">Loading clients…</p>
      : list.isError && !list.data ? <p role="alert" className="crm-empty management-card">Could not load clients. <button type="button" className="auth-link" onClick={() => void list.refetch()}>Retry</button></p>
      : !list.data?.length ? <div className="crm-empty management-card">
        <h2>No clients yet</h2><p>Clients are added when you convert an enquiry, invite someone to a project, or add one here.</p>
      </div>
      : !rows.length ? <div className="management-card crm-empty-row">
        <p>{deferred ? 'No clients match “' + deferred + '”.' : emptySegment[segment]}</p>
        <button type="button" className="auth-link" onClick={clear}>Clear</button>
      </div>
      : <div className="management-card crm-grid-card">
        <div className="crm-client-count">{filtered.length} {filtered.length === 1 ? 'client' : 'clients'}</div>
        <div className="crm-grid crm-client-grid crm-grid-header" aria-hidden="true">
          <span>Client</span><span>Status</span><span>Primary contact</span><span>Work</span><span>Last activity</span><span />
        </div>
        {rows.map(({ client, status, domain, contacts, primary, work, activity, projectCount }) => {
          const extraContacts = Math.max(0, contacts.length - Number(Boolean(primary)))
          const activityLabel = activity.label + ' · ' + shortActivityTime(activity.at)
          return <div className="crm-grid crm-client-grid crm-click-row" key={client.id} onClick={() => open(client.id)}>
            <button type="button" className="crm-row-name crm-client-name" aria-label={client.name} onClick={(event) => { event.stopPropagation(); open(client.id) }}>
              <Avatar name={client.name} square={client.kind === 'company'} />
              <span><strong title={client.name}>{client.name}</strong><small title={domain}>{domain || contacts.length + (contacts.length === 1 ? ' contact' : ' contacts')}</small></span>
            </button>
            <span className="crm-client-status" data-status={status}>{statusNames[status]}</span>
            <div className="crm-primary-contact">
              <span><span title={primary?.name}>{primary?.name || '—'}</span>{extraContacts > 0 && <span className="crm-muted" aria-label={extraContacts + ' more contacts'}>+{extraContacts}</span>}</span>
              {primary?.email && <small title={primary.email}>{primary.email}</small>}
            </div>
            <span className="crm-client-work" title={work}>{work}</span>
            <time className="crm-client-activity" dateTime={activity.at} title={activityLabel + ' (' + absolute(activity.at) + ')'}>{activityLabel}</time>
            <div onClick={(event) => event.stopPropagation()}>
              <ClientActions client={client} admin={admin} locked={projectCount > 0} edit={() => edit(client)} removed={(id) => { if (id) open(id); else setPage(0) }} />
            </div>
          </div>
        })}
      </div>}
    {filtered.length > pageSize && <div className="crm-pagination">
      <button type="button" className="management-button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
      <span>Page {currentPage + 1}</span><button type="button" className="management-button" disabled={(currentPage + 1) * pageSize >= filtered.length} onClick={() => setPage(currentPage + 1)}>Next</button>
    </div>}
  </>
}
