import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Building2, Check, ChevronDown, SlidersHorizontal, X } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/ui/dropdown-menu'
import { absolute } from '@/lib/formatDate'
import type { WorkspaceRow } from '@/shell/queries'
import { Avatar, Segments } from './controls'
import { ClientActions } from './ClientActions'
import { ClientProjectAccess } from './ClientProjectAccess'
import { clientMatches, orderClients, shortActivityTime, useClientList, type ClientSort, type ClientStatus } from './clientList'
import type { Client, ClientKind } from './queries'

const segments = [
  { label: 'All', value: 'all' },
  { label: 'Active', value: 'active' },
  { label: 'Prospects', value: 'prospect' },
  { label: 'Past', value: 'past' },
] as const
type ClientSegment = (typeof segments)[number]['value']
const clientTypes = [
  { label: 'All types', value: 'all' }, { label: 'Companies', value: 'company' }, { label: 'Individuals', value: 'individual' },
] as const
const sortOptions = [
  { label: 'Last activity', menuLabel: 'Last activity (newest first)', value: 'activity' },
  { label: 'Name', menuLabel: 'Name (A–Z)', value: 'name' },
  { label: 'Most projects', menuLabel: 'Most projects', value: 'projects' },
] as const
const statusNames: Record<ClientStatus, string> = { active: 'Active', prospect: 'Prospect', past: 'Past', new: 'New' }
const statusHints: Record<ClientStatus, string> = {
  active: 'Has a project in progress', prospect: 'Has an open enquiry', past: 'All work completed', new: 'No linked projects or enquiries',
}
const emptySegment = { all: 'No clients yet.', active: 'No clients with work in progress.', prospect: 'No open enquiries right now.', past: 'No past clients yet.' }
const pageSize = 25

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts = text.split(new RegExp('(' + escaped + ')', 'gi'))
  return <>{parts.map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)}</>
}

function matches(text: string | null | undefined, query: string) {
  return Boolean(query && text?.toLowerCase().includes(query.toLowerCase()))
}

export function Clients({ org, admin, open, edit, create, newEnquiry, workspaces, workspace }: {
  org: string; admin: boolean; open: (id: string) => void; edit: (client: Client) => void
  create: () => void; newEnquiry: (client: Client) => void; workspaces: WorkspaceRow[]; workspace: string
}) {
  const [params, setParams] = useSearchParams()
  const rawKind = params.get('type')
  const kind = rawKind === 'company' || rawKind === 'individual' ? rawKind : 'all'
  const rawSort = params.get('sort')
  const sort: ClientSort = rawSort === 'name' || rawSort === 'projects' ? rawSort : 'activity'
  const [segment, setSegment] = useState<ClientSegment>('all')
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [page, setPage] = useState(0)
  const [accessClient, setAccessClient] = useState<Client>()
  const typeTrigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [search])

  const list = useClientList(org)
  const scoped = (list.data ?? []).filter((row) => !workspace || row.workspaceIds.includes(workspace))
  const counts = { all: 0, active: 0, prospect: 0, past: 0, new: 0 }
  const filtered = scoped.filter((row) => {
    if ((kind !== 'all' && row.client.kind !== kind) || !clientMatches(row, debounced)) return false
    counts.all++
    counts[row.status]++
    return segment === 'all' || row.status === segment
  })
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1))
  const rows = filtered.sort((a, b) => orderClients(a, b, sort)).slice(currentPage * pageSize, (currentPage + 1) * pageSize)
  const scope = new URLSearchParams({ org })
  if (workspace) scope.set('workspace', workspace)
  const enquiries = '/crm/enquiries?' + scope
  const typeLabel = clientTypes.find((option) => option.value === kind)?.label
  const sortLabel = sortOptions.find((option) => option.value === sort)?.label
  const clearSearch = () => { setSearch(''); setDebounced(''); setPage(0) }
  function updateParam(key: 'type' | 'sort', value?: string) {
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (value) next.set(key, value)
      else next.delete(key)
      return next
    }, { replace: true })
    setPage(0)
  }
  const setKind = (value: ClientKind | 'all') => updateParam('type', value === 'all' ? undefined : value)

  return <>
    <div className="crm-toolbar crm-client-toolbar">
      <Segments label="Client status" value={segment} select={(next) => { setSegment(next); setPage(0) }}
        options={segments.map((option) => ({ ...option, count: option.value === 'all' ? counts.all : counts[option.value] || undefined }))} />
      <div className="crm-tools">
        <input className="crm-search crm-client-search" aria-label="Search clients or contacts" type="search" placeholder="Search clients or contacts" value={search}
          onChange={(event) => { setSearch(event.target.value); setPage(0) }}
          onKeyDown={(event) => { if (event.key === 'Escape' && search) { event.preventDefault(); clearSearch() } }} />
        <div className="crm-client-type" data-filtered={kind !== 'all'}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><button type="button" ref={typeTrigger} className="management-button crm-client-type-trigger">
              <SlidersHorizontal size={14} aria-hidden="true" />{kind === 'all' ? 'Filter' : 'Type: ' + typeLabel}
            </button></DropdownMenuTrigger>
            <DropdownMenuContent className="lign-warm shell-menu crm-client-type-menu" align="end">
              <DropdownMenuLabel className="shell-menu-label">Type</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={kind}>
                {clientTypes.map((option) => <DropdownMenuRadioItem key={option.value} value={option.value} onSelect={() => setKind(option.value)}>
                  {option.label}{option.value === kind && <Check size={14} className="shell-menu-check" aria-hidden="true" />}
                </DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {kind !== 'all' && <button type="button" className="crm-client-type-clear" aria-label="Remove type filter" onClick={() => { setKind('all'); typeTrigger.current?.focus() }}>
            <X size={14} aria-hidden="true" />
          </button>}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button type="button" className="management-button crm-client-sort">
            Sort: {sortLabel}<ChevronDown size={14} aria-hidden="true" />
          </button></DropdownMenuTrigger>
          <DropdownMenuContent className="lign-warm shell-menu crm-client-type-menu" align="end">
            <DropdownMenuRadioGroup value={sort}>
              {sortOptions.map((option) => <DropdownMenuRadioItem key={option.value} value={option.value}
                onSelect={() => updateParam('sort', option.value === 'activity' ? undefined : option.value)}>
                {option.menuLabel}{option.value === sort && <Check size={14} className="shell-menu-check" aria-hidden="true" />}
              </DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
    {list.isPending ? <p role="status" className="crm-empty management-card">Loading clients…</p>
      : list.isError && !list.data ? <p role="alert" className="crm-empty management-card">Could not load clients. <button type="button" className="auth-link" onClick={() => void list.refetch()}>Retry</button></p>
      : !scoped.length ? <div className="crm-empty management-card crm-clients-first-run">
        <span className="crm-empty-icon"><Building2 size={20} aria-hidden="true" /></span>
        <h2>No clients yet</h2><p>Clients appear when you convert an enquiry or invite someone to a project. You can also add one now.</p>
        <div className="crm-header-actions">
          <button type="button" className="management-button management-primary" onClick={create}>New client</button>
          <Link className="management-button" to={enquiries}>Go to enquiries</Link>
        </div>
      </div>
      : !rows.length ? <div className="management-card crm-empty-row">
        {debounced || kind !== 'all' ? <>
          <p>{debounced ? 'No clients match “' + debounced + '”.' : 'No clients match this type.'}</p>
          {debounced && <button type="button" className="auth-link" onClick={clearSearch}>Clear search</button>}
          {kind !== 'all' && <button type="button" className="auth-link" onClick={() => setKind('all')}>Clear filter</button>}
        </> : <>
          <p>{emptySegment[segment]}</p>
          {segment === 'active' && counts.prospect > 0 && <button type="button" className="auth-link" onClick={() => { setSegment('prospect'); setPage(0) }}>See prospects</button>}
          {segment === 'prospect' && <Link className="auth-link" to={enquiries}>Go to enquiries →</Link>}
        </>}
      </div>
      : <div className="management-card crm-grid-card">
        <div className="crm-client-count">{filtered.length} {filtered.length === 1 ? 'client' : 'clients'}</div>
        <div className="crm-grid crm-client-grid crm-grid-header" aria-hidden="true">
          <span>Client</span><span>Status</span><span>Primary contact</span><span>Work</span><span>Last activity</span><span />
        </div>
        {rows.map(({ client, status, domain, contacts, primary, work, activity, projectCount }) => {
          const extraContacts = Math.max(0, contacts.length - Number(Boolean(primary)))
          const activityLabel = activity.label + ' · ' + shortActivityTime(activity.at)
          const website = matches(client.website, debounced) && !matches(domain, debounced) ? client.website : domain
          const alternate = !matches(primary?.name, debounced) && !matches(primary?.email, debounced)
            ? contacts.find((contact) => contact !== primary && (matches(contact.name, debounced) || matches(contact.email, debounced))) : undefined
          const contactDetail = alternate ? (matches(alternate.email, debounced) ? alternate.email : alternate.name) : primary?.email
          return <div className="crm-grid crm-client-grid crm-click-row" key={client.id} onClick={() => open(client.id)}>
            <button type="button" className="crm-row-name crm-client-name" aria-label={client.name} onClick={(event) => { event.stopPropagation(); open(client.id) }}>
              <Avatar name={client.name} square={client.kind === 'company'} />
              <span><strong title={client.name}><Highlight text={client.name} query={debounced} /></strong>
                <small title={website ?? undefined}><Highlight text={website || contacts.length + (contacts.length === 1 ? ' contact' : ' contacts')} query={debounced} /></small></span>
            </button>
            <span className="crm-client-status" data-status={status} title={statusHints[status]}>{statusNames[status]}</span>
            <div className="crm-primary-contact">
              <span><span title={primary?.name}><Highlight text={primary?.name || '—'} query={debounced} /></span>
                {extraContacts > 0 && <span className="crm-muted" aria-label={extraContacts + ' more contacts'}>+{extraContacts}</span>}</span>
              {contactDetail && <small title={alternate ? 'Matching contact: ' + contactDetail : contactDetail}><Highlight text={contactDetail} query={debounced} /></small>}
            </div>
            <span className="crm-client-work" title={work}>{work}</span>
            <time className="crm-client-activity" dateTime={activity.at} title={activityLabel + ' (' + absolute(activity.at) + ')'}>{activityLabel}</time>
            <div onClick={(event) => event.stopPropagation()}>
              <ClientActions client={client} admin={admin} projectCount={projectCount}
                open={() => open(client.id)} newEnquiry={() => newEnquiry(client)} giveAccess={() => setAccessClient(client)}
                edit={() => edit(client)} removed={(id) => { if (id) open(id); else setPage(0) }} />
            </div>
          </div>
        })}
      </div>}
    {filtered.length > pageSize && <div className="crm-pagination">
      <button type="button" className="management-button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
      <span>Page {currentPage + 1}</span><button type="button" className="management-button" disabled={(currentPage + 1) * pageSize >= filtered.length} onClick={() => setPage(currentPage + 1)}>Next</button>
    </div>}
    {accessClient && <ClientProjectAccess client={accessClient} workspaces={workspaces} close={() => setAccessClient(undefined)} />}
  </>
}
