import { useDeferredValue, useEffect, useState } from 'react'
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { Columns3, Globe, List, Mail, PencilLine, Phone, Search, SlidersHorizontal, Users } from 'lucide-react'
import * as Popover from '@radix-ui/react-popover'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { relative } from '@/lib/formatDate'
import { supabase } from '@/lib/supabase'
import { enquirySourceLabels, useEnquiryAssignees } from './enquiryFormQueries'
import type { WorkspaceRow } from '@/shell/queries'
import { Avatar, CrmSelect, Segments, StagePill, followUpLabel } from './controls'
import { dateKey, formatEnquiryListValue, isOpen, openStages, saveEnquiryChanges, useFollowUps } from './enquiryPresentation'
import { LostReason } from './LostReason'
import { crmError, emptyCrmFilters, fetchCrmList, stages, type Enquiry, type Stage } from './queries'

const workspaceOptions = (workspaces: WorkspaceRow[]) => [{ value: '', label: 'All workspaces' }, ...workspaces.map((w) => ({ value: w.id, label: w.name }))]
const stageOptions = stages.map(([value, label]) => ({ value, label }))
const defaultAssignees = [{ value: '', label: 'All assignees' }, { value: 'mine', label: 'Assigned to me' }, { value: 'unassigned', label: 'Unassigned' }]
const storageKey = 'lign.crm.enquiries.view'
const emptyStage: Record<Stage | 'open', string> = {
  open: 'No open enquiries yet.',
  new: 'No new enquiries yet.',
  contacted: 'No contacted enquiries yet.',
  proposal_sent: 'No enquiries with proposals sent yet.',
  won: 'No won enquiries yet.',
  lost: 'No lost enquiries yet.',
}

function EnquiriesFirstRun({ create, connect, formConnected }: {
  create: () => void; connect?: () => void; formConnected: boolean
}) {
  return <section className="management-card crm-enquiry-first-run" aria-labelledby="first-enquiry-title">
    <h2 id="first-enquiry-title">Bring every new enquiry into one place</h2>
    <p>Track each lead from first contact to a won project.</p>
    <ol className="crm-enquiry-pipeline" aria-label="Enquiry pipeline">
      {['New', 'Contacted', 'Proposal sent', 'Won'].map((stage) => <li key={stage}><span>{stage}</span></li>)}
    </ol>
    <div className="crm-enquiry-options" data-single={!connect}>
      {connect && <section>
        <span className="crm-empty-icon"><Globe size={20} aria-hidden="true" /></span>
        <div className="crm-enquiry-option-heading"><h3>Connect your website form</h3>
          {!formConnected && <span className="crm-source">Recommended</span>}</div>
        <p>New form submissions arrive here automatically.</p>
        <button type="button" className="management-button management-primary" onClick={connect}>
          {formConnected ? 'Enquiry form settings' : 'Connect form'}
        </button>
      </section>}
      <section>
        <span className="crm-empty-icon"><PencilLine size={20} aria-hidden="true" /></span>
        <h3>Add an enquiry yourself</h3>
        <p>For calls, emails and referrals.</p>
        <button type="button" className="management-button" onClick={create}>New enquiry</button>
      </section>
    </div>
  </section>
}

const sourceIcons = { call: Phone, email: Mail, referral: Users, walk_in: Users, website: Globe, form: Globe } as const

function EnquiryMeta({ item }: { item: Enquiry }) {
  const source = enquirySourceLabels[item.source]
  const Icon = sourceIcons[item.source as keyof typeof sourceIcons] ?? PencilLine
  return <><strong className="crm-enquiry-title">{item.title}</strong><small className="crm-enquiry-meta">
    <span>{item.name}{item.company && item.company !== item.name ? ' · ' + item.company : ''}</span>
    {source && <span className="crm-enquiry-source">· <Icon size={12} aria-hidden="true" /> {source}</span>}
  </small></>
}

function EnquiryTiming({ item }: { item: Enquiry }) {
  if (!isOpen(item.status)) return <span className="crm-enquiry-closed">
    {item.closed_at
      ? <time dateTime={item.closed_at}>{new Date(item.closed_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</time>
      : '—'}
    {item.status === 'lost' && item.lost_reason && <small title={item.lost_reason}>{item.lost_reason}</small>}
  </span>

  return <span className={item.follow_up_on && item.follow_up_on <= dateKey() ? 'crm-overdue' : undefined}>
    {item.follow_up_on ? followUpLabel(item.follow_up_on, true) : '—'}
  </span>
}

function Assignee({ name }: { name?: string | null }) {
  return name ? <span className="crm-assignee"><Avatar name={name} /><span>{name.trim().split(/\s+/)[0]}</span></span> : <span className="crm-muted">Unassigned</span>
}

export function Enquiries({ org, workspaces, workspace, all, open, create, connect, formConnected, highlighted, clearHighlight }: {
  org: string; workspaces: WorkspaceRow[]; workspace: string
  all: Pick<UseQueryResult<{ total: number }>, 'data' | 'isPending' | 'isError' | 'refetch'>
  open: (id: string) => void; create: () => void; connect?: () => void; formConnected: boolean; highlighted?: string; clearHighlight: (id: string) => void
}) {
  const cache = useQueryClient()
  const [params, setParams] = useSearchParams()
  const stage = stages.find(([value]) => value === params.get('stage'))?.[0] ?? 'open'
  const closed = stage === 'won' || stage === 'lost'
  const due = !closed && params.get('due') === '1'
  const search = params.get('q') ?? ''
  const assignee = params.get('assignee') ?? ''
  const [limit, setLimit] = useState(1)
  const [lost, setLost] = useState<Enquiry>()
  const [moving, setMoving] = useState(false)
  const [dropStage, setDropStage] = useState<Stage>()
  const [view, setView] = useState(() => {
    try { return localStorage.getItem(storageKey) === 'board' ? 'board' : 'list' } catch { return 'list' }
  })
  const day = dateKey()
  const deferredSearch = useDeferredValue(search.trim())
  const dueCount = useFollowUps(org, day)
  const stats = useQuery({
    queryKey: ['crm', org, 'open-count'],
    queryFn: async () => (await Promise.all(openStages.map((status) => fetchCrmList(org, 'enquiries', { ...emptyCrmFilters, status })))).reduce((sum, result) => sum + result.total, 0),
  })
  const assignees = useEnquiryAssignees(org)
  const assigneeOptions = (assignees.data ?? []).map((member) => ({ value: member.id, label: member.name }))
  const matches = useQuery({
    queryKey: ['crm', org, 'enquiry-view', workspace, deferredSearch, stage, due, assignee, view, limit, day],
    queryFn: async () => {
      const statuses = stage === 'open' ? openStages : [stage]
      return Promise.all(statuses.map(async (status) => {
        const pages = await Promise.all(Array.from({ length: limit }, (_, page) => fetchCrmList(org, 'enquiries', {
          workspace, search: deferredSearch, status, assignee, due: due ? day : null, page,
        })))
        return { status, total: pages[0].total, rows: pages.flatMap((page) => page.rows as Enquiry[]) }
      }))
    },
  })
  const rows = matches.data?.flatMap((group) => group.rows).sort((a, b) => b.created_at.localeCompare(a.created_at)) ?? []
  const visibleHighlight = highlighted && rows.some(({ id }) => id === highlighted) ? highlighted : ''
  useEffect(() => {
    if (!visibleHighlight) return
    const timer = window.setTimeout(() => clearHighlight(visibleHighlight), 2000)
    return () => window.clearTimeout(timer)
  }, [visibleHighlight, clearHighlight])
  const projectIds = [...new Set(rows.flatMap((item) => item.project_id ? [item.project_id] : []))].sort()
  const projects = useQuery({
    queryKey: ['crm', org, 'enquiry-project-names', projectIds], enabled: projectIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('projects').select('id,name').in('id', projectIds)
      if (error) throw error
      return new Map(data.map((row) => [row.id, row.name]))
    },
  })
  const filters = Number(Boolean(workspace)) + Number(Boolean(assignee))
  const hasFilters = Boolean(filters || deferredSearch || due)
  const firstRun = all.data?.total === 0 && !rows.length
  const showToolbar = Boolean(all.data?.total || rows.length)
  function setFilters(changes: Record<string, string>) {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    setParams(next, { replace: true, preventScrollReset: true })
    setLimit(1)
  }
  const clear = () => setFilters({ q: '', stage: '', due: '', assignee: '', workspace: '', ws: '' })
  async function move(item: Enquiry, status: Stage, reason?: string) {
    if (moving || item.converted_at || item.status === status) return
    if (status === 'lost' && !reason) { setLost(item); return }
    setMoving(true)
    try {
      await saveEnquiryChanges(item, { status, lost_reason: reason ?? '' })
      await cache.invalidateQueries({ queryKey: ['crm'] })
      setLost(undefined)
    } catch (error) { toast.error(crmError(error, 'Could not change the enquiry stage.')) }
    finally { setMoving(false) }
  }

  if (firstRun) return <EnquiriesFirstRun create={create} connect={connect} formConnected={formConnected} />

  return <>
    {showToolbar && <div className="crm-enquiry-toolbar-container">
      <div className="crm-toolbar crm-enquiry-toolbar">
        <div className="crm-enquiry-stage-strip">
          <Segments label="Enquiry stages" value={stage} select={(value) => setFilters({
            stage: value === 'open' ? '' : value,
            ...(value === 'won' || value === 'lost' ? { due: '' } : {}),
          })}
            options={[{ value: 'open', label: 'Open', count: stats.data || undefined }, ...stageOptions]} />
        </div>
        {!closed && !!(dueCount.data || due) && <button type="button" className="management-button crm-due-chip" aria-pressed={due}
          onClick={() => setFilters({ due: due ? '' : '1' })}>Follow-ups due {dueCount.data ?? 0}</button>}
        <div className="crm-tools">
          <input className="crm-search crm-enquiry-search" aria-label="Search enquiries" type="search" placeholder="Search enquiries" value={search}
            onChange={(event) => setFilters({ q: event.target.value })} />
          <Popover.Root>
            <Popover.Trigger asChild>
              <button type="button" className="crm-icon-button crm-enquiry-search-trigger" data-filtered={Boolean(search.trim())} aria-label="Open enquiry search">
                <Search size={16} aria-hidden="true" />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content className="lign-warm shell-menu crm-enquiry-search-panel" align="end" sideOffset={6} collisionPadding={12}>
                <input className="crm-search" aria-label="Search enquiries" type="search" placeholder="Search enquiries" value={search}
                  onChange={(event) => setFilters({ q: event.target.value })} />
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <Popover.Root>
            <Popover.Trigger asChild><button type="button" className="management-button crm-filter" data-filtered={filters > 0}><SlidersHorizontal size={14} />Filter{filters > 0 && ' · ' + filters}</button></Popover.Trigger>
            <Popover.Portal><Popover.Content className="lign-warm shell-menu crm-filter-panel" align="end" sideOffset={6} collisionPadding={12}>
              {workspaces.length > 1 && <div className="crm-field"><span>Workspace</span><CrmSelect label="Workspace" value={workspace} options={workspaceOptions(workspaces)}
                onChange={(value) => setFilters({ workspace: value, ws: '', assignee: '' })} /></div>}
              <div className="crm-field"><span>Assignee</span><CrmSelect label="Assignee" value={assignee}
                options={[...defaultAssignees, ...assigneeOptions]}
                onChange={(value) => setFilters({ assignee: value })} /></div>
              {filters > 0 && <button type="button" className="auth-link" onClick={() => setFilters({ workspace: '', ws: '', assignee: '' })}>Clear</button>}
            </Popover.Content></Popover.Portal>
          </Popover.Root>
          <div className="crm-view" role="group" aria-label="Enquiry view">
            {([{ key: 'list', label: 'List', Icon: List }, { key: 'board', label: 'Board', Icon: Columns3 }] as const).map(({ key, label, Icon }) => <button type="button" key={key}
              className="crm-icon-button" aria-label={label} aria-pressed={view === key} onClick={() => {
                setView(key); setLimit(1)
                try { localStorage.setItem(storageKey, key) } catch { /* Keep the current choice. */ }
              }}><Icon size={17} /></button>)}
          </div>
        </div>
      </div>
    </div>}
    {matches.isPending ? <p className="crm-empty management-card" role="status">Loading enquiries…</p>
      : matches.isError ? <p className="crm-empty management-card" role="alert">Could not load enquiries. <button type="button" className="auth-link" onClick={() => void matches.refetch()}>Retry</button></p>
      : !rows.length && all.isPending ? <p className="crm-empty management-card" role="status">Loading enquiries…</p>
      : !rows.length && all.isError && !all.data ? <p className="crm-empty management-card" role="alert">Could not load enquiries. <button type="button" className="auth-link" onClick={() => void all.refetch()}>Retry</button></p>
      : !rows.length ? <div className="management-card crm-empty-row">
        <p>{hasFilters ? 'No enquiries match these filters.' : emptyStage[stage]}</p>
        {hasFilters && <button type="button" className="auth-link" onClick={clear}>Clear filters</button>}
      </div>
      : view === 'board' ? <div className="crm-board" aria-label="Enquiries by stage">{stages.map(([status, label]) => {
        const group = matches.data?.find((item) => item.status === status)
        return <section key={status} data-drop={dropStage === status} onDragOver={(event) => { if (event.dataTransfer.types.includes('application/lign-enquiry')) { event.preventDefault(); setDropStage(status) } }}
          onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropStage(undefined) }}
          onDrop={(event) => { event.preventDefault(); setDropStage(undefined); const item = rows.find((row) => row.id === event.dataTransfer.getData('application/lign-enquiry')); if (item) void move(item, status) }}>
          <h2>{label} <small>{group?.total ?? 0}</small></h2>
          {group?.rows.map((item) => <article key={item.id} data-new-enquiry={highlighted === item.id} draggable={!item.converted_at && !moving} onDragStart={(event) => {
            event.dataTransfer.setData('application/lign-enquiry', item.id); event.dataTransfer.effectAllowed = 'move'
          }} onDragEnd={() => setDropStage(undefined)}>
            <button type="button" className="crm-row-name" aria-label={item.title} onClick={() => open(item.id)}><EnquiryMeta item={item} /></button>
            <div className="crm-board-meta"><Assignee name={item.assignee_name} /><EnquiryTiming item={item} /></div>
            <CrmSelect label={'Stage for ' + item.title} value={item.status} options={stageOptions} disabled={Boolean(item.converted_at) || moving}
              onChange={(next) => void move(item, next)} />
          </article>)}
        </section>
      })}</div> : <div className="management-card crm-grid-card">
        <div className="crm-grid crm-enquiry-grid crm-grid-header" aria-hidden="true"><span>Enquiry</span><span>Stage</span><span>Assignee</span><span>{closed ? (stage === 'won' ? 'Won' : 'Lost') : 'Next follow-up'}</span><span>Value</span><span>Received</span></div>
        {rows.map((item) => <div key={item.id} data-new-enquiry={highlighted === item.id} className="crm-grid crm-enquiry-grid crm-click-row" onClick={() => open(item.id)}>
          <div>
            <button type="button" className="crm-row-name" aria-label={item.title} onClick={(event) => { event.stopPropagation(); open(item.id) }}><EnquiryMeta item={item} /></button>
          </div>
          <div className="crm-stage-cell"><StagePill stage={item.status} />{item.project_id && item.project_workspace_id &&
            <Link className="auth-link" to={'/workspace/' + item.project_workspace_id + '/project/' + item.project_id + '/overview'} onClick={(event) => event.stopPropagation()}>
              {projects.data?.get(item.project_id) ?? 'Project'} →
            </Link>}</div>
          <Assignee name={item.assignee_name} /><EnquiryTiming item={item} />
          <span className="crm-money" data-empty={item.estimated_value == null}>{formatEnquiryListValue(item.estimated_value, item.currency) ?? '—'}</span>
          <span className="crm-muted">{relative(item.created_at)}</span>
        </div>)}
      </div>}
    {matches.data?.some((group) => group.rows.length < group.total) && <div className="crm-pagination">
      <button type="button" className="management-button" onClick={() => setLimit(limit + 1)}>Load more enquiries</button>
    </div>}
    {lost && <LostReason busy={moving} onClose={() => setLost(undefined)} onSubmit={(reason) => void move(lost, 'lost', reason)} />}
  </>
}
