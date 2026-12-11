import { useEffect, useState } from 'react'
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { Check, CircleDashed, Columns3, Globe, List, PencilLine, Search, Users } from 'lucide-react'
import * as Popover from '@radix-ui/react-popover'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { studioDisciplines, useOrganizationDesignProfile } from '@/features/organization/designProfile'
import { useSession } from '@/auth/SessionProvider'
import { relative } from '@/lib/formatDate'
import { supabase } from '@/lib/supabase'
import { enquirySources, useEnquiryAssignees } from './enquiryFormQueries'
import { EnquiryBoard, EnquiryMeta, EnquiryProjectLink, sourceIcons } from './EnquiryBoard'
import { FilterChips, FilterMenu } from '@/ui/FilterMenu'
import { Avatar, ProjectStageIndicator, Segments, StagePill, followUpLabel } from './controls'
import { contactOutcomeLabel, enquiryContext, enquiryName, enquiryStageAction, followUpStatus, formatEnquiryListValue, isOpen, openStages, saveEnquiryChanges, stageFollowsProject, useEnquiryToday, useFollowUps, useOpenEnquirySummary } from './enquiryPresentation'
import { EnquiryStageNote } from './EnquiryStageNote'
import { LostReason } from './LostReason'
import { LogContact } from './LogContact'
import { FollowUpDialog } from './FollowUpDialog'
import { crmError, fetchCrmList, stages, type Enquiry, type Stage } from './queries'

const stageOptions = stages.map(([value, label]) => ({ value, label }))
const sourceOptions = enquirySources.map(([value, label]) => {
  const Icon = sourceIcons[value]
  return { value, label, icon: <Icon size={14} /> }
})
const storageKey = 'lign.crm.enquiries.view'
function readShowClosed(key: string) {
  try { return localStorage.getItem(key) === 'true' } catch { return false }
}
const emptyStage: Record<Stage | 'open', string> = {
  open: 'No open enquiries yet.',
  new: 'No new enquiries yet.',
  contacted: 'No contacted enquiries yet.',
  scoping: 'No enquiries in scoping yet.',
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

function EnquiryTiming({ item, today }: { item: Enquiry; today: string }) {
  if (!isOpen(item.status)) return <span className="crm-enquiry-closed">
    {item.closed_at
      ? <time dateTime={item.closed_at}>{new Date(item.closed_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</time>
      : '—'}
    {item.status === 'lost' && item.lost_reason && <small title={item.lost_reason}>{item.lost_reason}</small>}
  </span>

  return <span className="crm-enquiry-next">
    {item.follow_up_on && item.next_follow_up_action && <span>{item.next_follow_up_action}</span>}
    <small className={['overdue', 'due_today'].includes(followUpStatus(item.follow_up_on, today)) ? 'crm-overdue' : 'crm-muted'}>
      {item.follow_up_on ? followUpLabel(item.follow_up_on, today)
        : <span role="img" aria-label="No follow-up planned" title="No follow-up planned">—</span>}
    </small>
    {item.last_contact_outcome && <small className="crm-muted">{contactOutcomeLabel(item.last_contact_outcome)}</small>}
  </span>
}

function Assignee({ name }: { name?: string | null }) {
  return name ? <span className="crm-assignee"><Avatar name={name} /><span>{name.trim().split(/\s+/)[0]}</span></span> : <span className="crm-muted">Unassigned</span>
}

export function Enquiries({ org, workspace, all, open, create, connect, formConnected, highlighted, clearHighlight, convert }: {
  org: string; workspace: string
  all: Pick<UseQueryResult<{ total: number }>, 'data' | 'isPending' | 'isError' | 'refetch'>
  open: (id: string) => void; convert?: (id: string) => void; create: () => void; connect?: () => void; formConnected: boolean; highlighted?: string; clearHighlight: (id: string) => void
}) {
  const cache = useQueryClient()
  const profile = useOrganizationDesignProfile(org)
  const projectTypes = new Map(studioDisciplines(profile.data).catalog.map(({ id, label }) => [id, label]))
  const { user } = useSession()
  const [params, setParams] = useSearchParams()
  const stage = stages.find(([value]) => value === params.get('stage'))?.[0] ?? 'open'
  const closed = stage === 'won' || stage === 'lost'
  const activeSearch = params.get('q') ?? ''
  const searchTerm = activeSearch.trim()
  const [searchDraft, setSearchDraft] = useState({ committed: activeSearch, value: activeSearch })
  if (searchDraft.committed !== activeSearch) setSearchDraft({ committed: activeSearch, value: activeSearch })
  const search = searchDraft.committed === activeSearch ? searchDraft.value : activeSearch
  const assignees = useEnquiryAssignees(org)
  const rawAssignee = params.get('assignee') ?? ''
  const soleAssigneeId = assignees.data?.soleAssigneeId
  const assignee = rawAssignee === 'mine' ? 'me' : rawAssignee === 'unassigned' && soleAssigneeId ? '' : rawAssignee
  const sources = (params.get('source') ?? '').split(',')
  const selectedSources = sourceOptions.filter(({ value }) => sources.includes(value))
  const sourceParam = selectedSources.map(({ value }) => value).join(',')
  const [limit, setLimit] = useState(1)
  const [lost, setLost] = useState<Enquiry>()
  const [reopening, setReopening] = useState<Enquiry>()
  const [moving, setMoving] = useState(false)
  const [stageNote, setStageNote] = useState<{ enquiry: Enquiry; kind: 'won' | 'correct' }>()
  const [stageError, setStageError] = useState('')
  const [contactEnquiry, setContactEnquiry] = useState<{ enquiry: Enquiry; advance: boolean }>()
  const closedKey = 'lign.crm.enquiries.showClosed.' + (user?.id ?? 'anonymous')
  const [closedPreference, setClosedPreference] = useState(() => ({ key: closedKey, value: readShowClosed(closedKey) }))
  const showClosed = closedPreference.key === closedKey ? closedPreference.value : readShowClosed(closedKey)
  const [expandedClosed, setExpandedClosed] = useState<Stage[]>([])
  const [view, setView] = useState(() => {
    try { return localStorage.getItem(storageKey) === 'board' ? 'board' : 'list' } catch { return 'list' }
  })
  const board = view === 'board'
  const due = !board && !closed && params.get('due') === '1'
  const day = useEnquiryToday(org)
  useEffect(() => {
    if (search === activeSearch) return
    const timer = window.setTimeout(() => {
      setParams((current) => {
        const next = new URLSearchParams(current)
        if (search) next.set('q', search)
        else next.delete('q')
        return next
      }, { replace: true, preventScrollReset: true })
      setLimit(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [activeSearch, search, setParams])
  const dueCount = useFollowUps(org, day, workspace)
  const stats = useOpenEnquirySummary(org, workspace)
  const currentName = assignees.data?.assignees.find(({ id }) => id === user?.id)?.name ?? user?.email
  const assigneeOptions = [
    { value: '', label: 'Anyone', icon: <Users size={14} /> },
    { value: 'me', label: 'Me', icon: <Avatar name={currentName} /> },
    ...(assignees.data && !soleAssigneeId ? [{ value: 'unassigned', label: 'Unassigned', icon: <CircleDashed size={16} /> }] : []),
    ...(assignees.data?.assignees ?? []).filter(({ id }) => id !== user?.id).map(({ id, name }) =>
      ({ value: id, label: name, icon: <Avatar name={name} /> })),
  ]
  const matches = useQuery({
    queryKey: ['crm', user?.id, org, 'enquiry-view', workspace, searchTerm, board ? 'all' : stage, due, assignee, sourceParam, view, limit, day],
    queryFn: async () => {
      const statuses = board ? stages.map(([status]) => status) : stage === 'open' ? openStages : [stage]
      return Promise.all(statuses.map(async (status) => {
        const pages = await Promise.all(Array.from({ length: limit }, (_, page) => fetchCrmList(org, 'enquiries', {
          workspace, search: searchTerm, status, assignee, sources: selectedSources.map(({ value }) => value), due: due ? day : null, page,
        })))
        return { status, total: pages[0].total, values: pages[0].values, rows: pages.flatMap((page) => page.rows as Enquiry[]) }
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
  const filterChips = [
    ...(assignee ? [{ label: 'Assignee: ' + (assigneeOptions.find(({ value }) => value === assignee)?.label ?? 'Selected member'),
      remove: () => setFilters({ assignee: '' }) }] : []),
    ...selectedSources.map(({ value, label }) => ({ label: 'Source: ' + label,
      remove: () => setFilters({ source: selectedSources.filter((source) => source.value !== value).map((source) => source.value).join(',') }) })),
  ]
  const hasFilters = Boolean(filterChips.length || searchTerm || due)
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
  const clearMenu = () => setFilters({ assignee: '', source: '' })
  function clearSearch() {
    setSearchDraft({ committed: activeSearch, value: '' })
    setFilters({ q: '' })
  }
  function clear() {
    setSearchDraft({ committed: activeSearch, value: '' })
    setFilters({ q: '', stage: '', due: '', assignee: '', source: '' })
  }
  function requestMove(item: Enquiry, status: Stage) {
    if (moving) return
    setStageError('')
    const action = enquiryStageAction(item, status, Boolean(convert))
    if (action === 'lost') setLost(item)
    if (action === 'won' || action === 'correct') setStageNote({ enquiry: item, kind: action })
    if (action === 'contact') setContactEnquiry({ enquiry: item, advance: true })
    if (action === 'brief') convert?.(item.id)
  }

  async function move(item: Enquiry, status: Stage, changes: Record<string, unknown>) {
    if (moving) return
    setMoving(true)
    setStageError('')
    try {
      await saveEnquiryChanges(item, { ...changes, status })
      await Promise.all(['crm', 'notification', 'project', 'projects', 'project-portfolio', 'home'].map((key) => cache.invalidateQueries({ queryKey: [key] })))
      setLost(undefined)
      setStageNote(undefined)
    } catch (error) {
      setStageError(crmError(error, 'Could not change the enquiry stage.'))
      if (error && typeof error === 'object' && 'code' in error && error.code === 'PT409') {
        await cache.invalidateQueries({ queryKey: ['crm'] })
        setLost(undefined)
        setStageNote(undefined)
        toast.error('The enquiry changed. The board has been refreshed.')
      }
    }
    finally { setMoving(false) }
  }

  if (firstRun) return <EnquiriesFirstRun create={create} connect={connect} formConnected={formConnected} />

  return <>
    {showToolbar && <div className="crm-enquiry-toolbar-container" data-board={board}>
      <div className="crm-toolbar crm-enquiry-toolbar">
        {board ? <button type="button" className="management-button crm-show-closed" aria-pressed={showClosed} onClick={() => {
          const next = !showClosed
          setClosedPreference({ key: closedKey, value: next })
          setExpandedClosed([])
          try { localStorage.setItem(closedKey, String(next)) } catch { /* Keep the current choice. */ }
        }}>{showClosed && <Check size={14} aria-hidden="true" />}Show closed</button> : <div className="crm-enquiry-stage-strip">
          <Segments label="Enquiry stages" value={stage} select={(value) => setFilters({
            stage: value === 'open' ? '' : value,
            ...(value === 'won' || value === 'lost' ? { due: '' } : {}),
          })}
            options={[{ value: 'open', label: 'Open', count: stats.data?.open || undefined }, ...stageOptions]} />
        </div>}
        {!board && !closed && !!(dueCount.data || due) && <button type="button" className="management-button crm-due-chip" aria-pressed={due}
          onClick={() => setFilters({ due: due ? '' : '1' })}>Follow-ups due {dueCount.data ?? 0}</button>}
        <FilterChips chips={filterChips} />
        <div className="crm-tools">
          <input className="crm-search crm-enquiry-search" aria-label="Search enquiries" type="search" placeholder="Search enquiries" value={search}
            onChange={(event) => setSearchDraft({ committed: activeSearch, value: event.target.value })} />
          <Popover.Root>
            <Popover.Trigger asChild>
              <button type="button" className="crm-icon-button crm-enquiry-search-trigger" data-filtered={Boolean(search.trim())} aria-label="Open enquiry search">
                <Search size={16} aria-hidden="true" />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content className="lign-warm shell-menu crm-enquiry-search-panel" align="end" sideOffset={6} collisionPadding={12}>
                <input className="crm-search" aria-label="Search enquiries" type="search" placeholder="Search enquiries" value={search}
                  onChange={(event) => setSearchDraft({ committed: activeSearch, value: event.target.value })} />
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <FilterMenu chips={filterChips} clear={clearMenu} sections={[
            { label: 'Assignee', options: assigneeOptions, searchAfter: assignees.data && !soleAssigneeId ? 3 : 2, showSearch: (assignees.data?.assignees.length ?? 0) > 8,
              value: assignee, onChange: (value) => setFilters({ assignee: value }) },
            { label: 'Source', options: sourceOptions, value: selectedSources.map(({ value }) => value),
              onChange: (value) => setFilters({ source: sourceOptions.filter((option) =>
                option.value === value ? !sources.includes(value) : sources.includes(option.value)).map((option) => option.value).join(',') }) },
          ]} />
          <div className="crm-view" role="group" aria-label="Enquiry view">
            {([{ key: 'list', label: 'List', Icon: List }, { key: 'board', label: 'Board', Icon: Columns3 }] as const).map(({ key, label, Icon }) => <button type="button" key={key}
              className="crm-icon-button" aria-label={label} aria-pressed={view === key} onClick={() => {
                setView(key); setLimit(1)
                try { localStorage.setItem(storageKey, key) } catch { /* Keep the current choice. */ }
              }}><Icon size={17} /></button>)}
          </div>
        </div>
      </div>
      {search.trim() && <div className="crm-enquiry-search-chip">
        <FilterChips chips={[{ label: 'Search: ' + search.trim(), remove: clearSearch }]} />
      </div>}
    </div>}
    {matches.isPending ? <p className="crm-empty management-card" role="status">Loading enquiries…</p>
      : matches.isError ? <p className="crm-empty management-card" role="alert">Could not load enquiries. <button type="button" className="auth-link" onClick={() => void matches.refetch()}>Retry</button></p>
      : !rows.length && all.isPending ? <p className="crm-empty management-card" role="status">Loading enquiries…</p>
      : !rows.length && all.isError && !all.data ? <p className="crm-empty management-card" role="alert">Could not load enquiries. <button type="button" className="auth-link" onClick={() => void all.refetch()}>Retry</button></p>
      : board ? <EnquiryBoard canStartBrief={Boolean(convert)} projectTypes={projectTypes} today={day} groups={matches.data ?? []} showClosed={showClosed} expandedClosed={expandedClosed}
        toggleClosed={(status) => setExpandedClosed((current) => current.includes(status) ? current.filter((item) => item !== status) : [...current, status])}
        projects={projects.data} highlighted={highlighted} moving={moving} create={create} open={open}
        move={requestMove} reopen={setReopening} logContact={(enquiry) => setContactEnquiry({ enquiry, advance: false })} />
      : !rows.length ? <div className="management-card crm-empty-row">
        <p>{hasFilters ? 'No enquiries match these filters.' : emptyStage[stage]}</p>
        {hasFilters && <button type="button" className="auth-link" onClick={clear}>Clear filters</button>}
      </div> : <div className="management-card crm-grid-card">
        <div className="crm-grid crm-enquiry-grid crm-grid-header" aria-hidden="true"><span>Enquiry</span><span>Stage</span><span>Assignee</span><span>{closed ? (stage === 'won' ? 'Won' : 'Lost') : 'Next follow-up'}</span><span>Value</span><span>Received</span></div>
        {rows.map((item) => <div key={item.id} data-new-enquiry={highlighted === item.id} className="crm-grid crm-enquiry-grid crm-click-row" onClick={() => open(item.id)}>
          <div>
            <button type="button" className="crm-row-name" aria-label={enquiryName(item)} aria-description={enquiryContext(item, projectTypes.get(item.project_type ?? ''))} onClick={(event) => { event.stopPropagation(); open(item.id) }}><EnquiryMeta item={item} discipline={projectTypes.get(item.project_type ?? '')} /></button>
          </div>
          <div className="crm-stage-cell"><span className="crm-stage-with-project"><StagePill stage={item.status} />
              {stageFollowsProject(item) && <ProjectStageIndicator />}
              {item.stage_review_reason && <span className="crm-source" title={item.stage_review_reason}>Needs review</span>}</span>
            <EnquiryProjectLink item={item} compact name={item.project_id ? projects.data?.get(item.project_id) : undefined} />
          </div>
          <Assignee name={item.assignee_name} /><EnquiryTiming today={day} item={item} />
          <span className="crm-money" data-empty={item.estimated_value == null}>{formatEnquiryListValue(item.estimated_value, item.currency) ?? '—'}</span>
          <span className="crm-muted">{relative(item.created_at)}</span>
        </div>)}
      </div>}
    {matches.data?.some((group) => group.rows.length < group.total &&
      (!board || showClosed || isOpen(group.status) || expandedClosed.includes(group.status))) && <div className="crm-pagination">
      <button type="button" className="management-button" onClick={() => setLimit(limit + 1)}>Load more enquiries</button>
    </div>}
    {lost && <LostReason enquiry={lost} busy={moving} error={stageError} onClose={() => setLost(undefined)}
      onSubmit={(reason, closeProject) => void move(lost, 'lost', { lost_reason: reason, close_linked_project: closeProject })} />}
    {stageNote && <EnquiryStageNote kind={stageNote.kind} busy={moving} error={stageError} onClose={() => setStageNote(undefined)}
      onSubmit={(note) => void move(stageNote.enquiry, stageNote.kind === 'won' ? 'won' : 'new', { stage_note: note })} />}
    {reopening && <FollowUpDialog reopen enquiry={reopening} onClose={() => setReopening(undefined)} />}
    {contactEnquiry && <LogContact enquiry={contactEnquiry.enquiry} advanceToContacted={contactEnquiry.advance} onClose={() => setContactEnquiry(undefined)} />}
  </>
}
