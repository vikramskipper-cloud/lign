import { lazy, Suspense, useDeferredValue, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Pencil } from 'lucide-react'
import { DatePicker } from '@/ui/DatePicker'
import { defaultRegional, useStudioPreferences } from '@/features/organization/preferences'
import { Drawer, useConfirm } from '@/ui/dialog'
import { DropdownMenuItem } from '@/ui/dropdown-menu'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { absolute, relative } from '@/lib/formatDate'
import { studioDisciplines, useOrganizationDesignProfile } from '@/features/organization/designProfile'
import { useWorkspaceMemberOptions } from '@/features/projects/newProject'
import { useProjectWorkspace } from '@/features/projects/projectWorkspace'
import type { WorkspaceRow } from '@/shell/queries'
import { Avatar, CrmSelect, MoreActions, StagePill } from './controls'
import { References } from './CrmEditor'
import { CreateClientModal } from './CreateClientModal'
import { EnquiryFields } from './EnquiryFields'
import { DiscoveryQuotes } from './DiscoveryQuotes'
import { InvitePicker } from '@/features/access/InvitePicker'
import { LostReason } from './LostReason'
import { LogContact } from './LogContact'
import { ReopenEnquiry } from './ReopenEnquiry'
import { enquirySourceLabels, enquirySources, useEnquiryAssignees } from './enquiryFormQueries'
import { contactOutcomeLabel, followUpDate, isOpen, saveEnquiryChanges, studioToday } from './enquiryPresentation'
import { crmError, crmRpc, emptyCrmFilters, stages, useCrmList, type Client, type Enquiry, type Stage } from './queries'

const NewProject = lazy(() => import('@/features/projects/NewProjectDialog').then((module) => ({ default: module.NewProjectDialog })))
const optionsFor = <Value extends string,>(values: readonly (readonly [Value, string])[]) => values.map(([value, label]) => ({ value, label }))
const sources = optionsFor([['form', 'Website form'], ['manual', 'Manual'], ...enquirySources])
const stageNames = Object.fromEntries(stages)

export function EnquiryDrawer({ enquiry, org, workspace, workspaces, managed, admin, close, convertInitially = false }: {
  enquiry: Enquiry; org: string; workspace: string; workspaces: WorkspaceRow[]; managed: string[]; admin: boolean; close: () => void
  convertInitially?: boolean
}) {
  const headerFocus = useRef<HTMLDivElement>(null)
  const cache = useQueryClient()
  const confirm = useConfirm()
  const { user } = useSession()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [lost, showLost] = useState(false)
  const [reopen, showReopen] = useState(false)
  const [logContact, showLogContact] = useState(false)
  const [convert, showConvert] = useState(convertInitially && !enquiry.converted_at)
  const [createClient, showCreateClient] = useState(false)
  const [clientSearch, setClientSearch] = useState('')
  const [contactOpen, setContactOpen] = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [title, setTitle] = useState<string>()
  const [notes, setNotes] = useState<string>()
  const [amount, setAmount] = useState<string>()
  const [currency, setCurrency] = useState<string>()
  const running = useRef(false)
  const open = isOpen(enquiry.status)
  const regional = useStudioPreferences(org).data?.regional
  const today = studioToday(regional?.timeZone ?? defaultRegional.timeZone)
  const members = useWorkspaceMemberOptions(enquiry.workspace_id ?? undefined)
  const assignees = useEnquiryAssignees(org)
  const assignedUser = enquiry.assigned_user_id ?? members.data?.find(({ memberId }) => memberId === enquiry.assigned_member_id)?.userId ?? ''
  const clients = useCrmList(org, 'clients', { ...emptyCrmFilters, search: useDeferredValue(clientSearch.trim()), enabled: !enquiry.client_id && !enquiry.converted_at })
  const history = useQuery({
    queryKey: ['crm', 'enquiry-activity', enquiry.id, enquiry.client_id, enquiry.created_by],
    queryFn: async () => {
      const [events, linkedClient] = await Promise.all([
        supabase.from('crm_history').select('id,event,detail,created_at,actor_id').eq('enquiry_id', enquiry.id).order('id', { ascending: false }),
        enquiry.client_id ? supabase.from('crm_clients').select('name').eq('id', enquiry.client_id).maybeSingle() : null,
      ])
      if (events.error) throw events.error
      const actors = [...new Set(
        [enquiry.created_by, ...events.data.map((entry) => entry.actor_id)].filter((id): id is string => Boolean(id)),
      )]
      const people = actors.length ? (await supabase.from('profiles').select('id,display_name').in('id', actors)).data : []
      return { events: events.data, clientName: linkedClient?.data?.name,
        people: new Map(people?.map((person) => [person.id, person.display_name])) }
    },
  })
  const creator = enquiry.created_by ? history.data?.people.get(enquiry.created_by) : undefined
  const intakeSource = enquiry.intake_channel === 'form' ? 'website form'
    : enquiry.intake_channel === 'webhook' ? 'website integration' : undefined
  const manualSource = !intakeSource && enquirySourceLabels[enquiry.source]
  const creationMessage = intakeSource ? `Enquiry received via ${intakeSource}.`
    : creator ? `${creator} created the enquiry.` : 'Enquiry created.'
  const design = useOrganizationDesignProfile(enquiry.project_type ? org : undefined)
  const discipline = studioDisciplines(design.data).catalog.find(({ id }) => id === enquiry.project_type)?.label ?? enquiry.intake_project_type
  const preferred = enquiry.workspace_id && managed.includes(enquiry.workspace_id) ? enquiry.workspace_id : workspace
  const destination = useProjectWorkspace(org, workspaces.filter(({ id }) => managed.includes(id)), preferred)
  const projectLink = enquiry.project_id && enquiry.project_workspace_id
    ? '/workspace/' + enquiry.project_workspace_id + '/project/' + enquiry.project_id + '/overview' : ''
  const dirty = (title !== undefined && title !== enquiry.title) || (notes !== undefined && notes !== enquiry.notes)
    || (amount !== undefined && amount !== String(enquiry.estimated_value ?? '')) || (currency !== undefined && currency !== (enquiry.currency ?? ''))

  async function update(changes: Record<string, unknown>, target = enquiry.workspace_id) {
    if (running.current) return false
    running.current = true
    setBusy(true)
    setError('')
    try {
      await saveEnquiryChanges(enquiry, changes, target)
      await cache.invalidateQueries({ queryKey: ['crm'] })
      return true
    } catch (failure) { setError(crmError(failure, 'Could not save this enquiry.')) }
    finally { running.current = false; setBusy(false) }
    return false
  }

  function stageTo(next: Stage) {
    if (next === enquiry.status) return
    if (next === 'lost') showLost(true)
    else void update({ status: next, lost_reason: '' })
  }
  function quickDate(days: number) {
    void update({ follow_up_on: followUpDate(today, days) })
  }
  async function saveValue(nextAmount: string, nextCurrency: string) {
    if (nextAmount && (!Number.isFinite(Number(nextAmount)) || Number(nextAmount) < 0) || nextCurrency && !/^[A-Z]{3}$/.test(nextCurrency)) {
      setError('Enter a non-negative value and a three-letter currency code.')
      return
    }
    if (nextAmount === String(enquiry.estimated_value ?? '') && nextCurrency === (enquiry.currency ?? '')) return
    if (await update({ estimated_value: nextAmount, currency: nextCurrency })) { setAmount(undefined); setCurrency(undefined) }
  }

  return <>
    <Drawer open={!convert} width={600} title={enquiry.title} onClose={close} dirty={dirty} dismissDisabled={busy} initialFocusRef={headerFocus} className="lign-warm crm-modal crm-enquiry-drawer"
      headerActions={<>
        <div className="crm-drawer-tools" ref={headerFocus} tabIndex={-1}>
          {enquiry.converted_at || enquiry.status === 'lost' ? <StagePill stage={enquiry.status} /> : <CrmSelect label="Stage" value={enquiry.status}
            options={optionsFor(stages)} onChange={stageTo} disabled={busy} />}
          <button type="button" className="crm-icon-button" aria-label="Edit enquiry title" disabled={busy} onClick={() => {
            setTitle(enquiry.title); setEditingTitle(true)
          }}><Pencil size={14} aria-hidden="true" /></button>
          {(admin || enquiry.created_by === user?.id) && <MoreActions label="Enquiry actions"><DropdownMenuItem disabled={busy} onSelect={async () => {
            if (!await confirm({ title: 'Delete enquiry?', description: 'This permanently removes the enquiry.', confirmLabel: 'Delete enquiry', tone: 'danger' })) return
            setBusy(true)
            try {
              await crmRpc('crm_manage_record', { p_org: org, p_kind: 'enquiry', p_id: enquiry.id, p_action: 'delete', p_target: null })
              close()
              await cache.invalidateQueries({ queryKey: ['crm'] })
            } catch (failure) { setError(crmError(failure, 'Could not delete this enquiry.')) }
            finally { setBusy(false) }
          }}>Delete enquiry</DropdownMenuItem></MoreActions>}
        </div>
        {editingTitle && <form className="crm-inline-title" onSubmit={async (event) => {
          event.preventDefault()
          if (!title?.trim()) return
          if (title.trim() === enquiry.title || await update({ title: title.trim() })) { setTitle(undefined); setEditingTitle(false) }
        }}>
          <label className="crm-field"><span className="sr-only">Enquiry title</span><input autoFocus required maxLength={120}
            value={title ?? enquiry.title} onChange={(event) => setTitle(event.target.value)} /></label>
          <button type="submit" className="management-button" disabled={busy}>Save</button>
          <button type="button" className="management-button" onClick={() => { setTitle(undefined); setEditingTitle(false) }}>Cancel</button>
        </form>}
      </>}
      footer={open || enquiry.status === 'won' || enquiry.status === 'lost' ? <>
        {open && <button type="button" className="crm-enquiry-loss-action" disabled={busy || dirty} onClick={() => showLost(true)}>Mark as lost</button>}
        {projectLink && <Link data-modal-primary to={projectLink}>Open project →</Link>}
        {enquiry.status === 'lost' && <button type="button" disabled={busy || dirty} onClick={() => showReopen(true)}>Reopen</button>}
        {enquiry.status !== 'lost' && !enquiry.converted_at && <button type="button" data-modal-primary disabled={!destination || busy || dirty} onClick={() => showConvert(true)}>Start project brief</button>}
      </> : undefined}>
      <div className="crm-enquiry-content">
        {error && <p className="crm-error" role="alert">{error}</p>}
        {enquiry.status === 'lost' && enquiry.lost_reason && <p className="crm-lost-reason">Lost · {enquiry.lost_reason}</p>}
        <section className="management-card crm-enquiry-card crm-enquiry-contact" aria-labelledby="enquiry-contact-title">
          <h3 id="enquiry-contact-title">Contact</h3>
          <div className="crm-enquiry-identity">
            <Avatar name={enquiry.name} />
            <div>
              <strong>{enquiry.name}</strong>
              {enquiry.company && <p>{enquiry.company}</p>}
            </div>
          </div>
          {(enquiry.email || enquiry.phone) && <div className="crm-enquiry-contact-links">
            {enquiry.email && <a className="auth-link" href={'mailto:' + enquiry.email}>{enquiry.email}</a>}
            {enquiry.phone && <a className="auth-link" href={'tel:' + enquiry.phone}>{enquiry.phone}</a>}
          </div>}
          {enquiry.client_id ? <Link className="auth-link crm-enquiry-client-link" to={'/crm/clients/' + enquiry.client_id + '?org=' + org}>Client{history.data?.clientName ? ': ' + history.data.clientName : ''} →</Link>
            : !enquiry.converted_at && <details><summary>Link to client</summary>
              <InvitePicker label="Existing client" value="" choices={((clients.data?.rows ?? []) as Client[]).map((client) => ({ id: client.id, name: client.name, context: client.email ?? undefined }))}
                onChange={(client_id) => void update({ client_id })} onSearchChange={setClientSearch} disabled={busy} />
              <button className="auth-link" type="button" disabled={busy} onClick={() => showCreateClient(true)}>Create client</button>
            </details>}
        </section>
        <section className="management-card crm-enquiry-card" aria-labelledby="enquiry-details-title">
          <h3 id="enquiry-details-title">Enquiry details</h3>
          <div className="crm-enquiry-facts">
            {discipline && <div><span>Project type</span><span>{discipline}</span></div>}
            {enquiry.intake_location && <div><span>Project location</span><span>{enquiry.intake_location}</span></div>}
          </div>
          <div className="crm-enquiry-fields">
            <div><span>Source</span><CrmSelect label="Source" value={enquiry.source} options={sources} disabled={busy || enquiry.intake_channel === 'form'} onChange={(source) => void update({ source })} /></div>
            <div><span>Workspace</span><CrmSelect label="Workspace" value={enquiry.workspace_id ?? ''} disabled={busy || Boolean(enquiry.converted_at)}
              options={[{ value: '', label: 'Unassigned' }, ...workspaces.map((item) => ({ value: item.id, label: item.name }))]}
              onChange={(id) => { if (id !== (enquiry.workspace_id ?? '')) void update({ assigned_user_id: assignedUser || null }, id || null) }} /></div>
            <div><span>Assignee</span><CrmSelect label="Assignee" value={assignedUser} disabled={busy}
              options={[{ value: '', label: 'Unassigned' }, ...(assignees.data ?? []).map((item) => ({ value: item.id, label: item.name }))]}
              onChange={(assigned_user_id) => void update({ assigned_user_id: assigned_user_id || null })} /></div>
            {open && <div><label htmlFor="crm-follow-up-date">Follow-up date</label><div className="crm-date-actions">
              <DatePicker id="crm-follow-up-date" label="Follow-up date" today={today} disablePast value={enquiry.follow_up_on ?? ''} disabled={busy}
                onChange={(date) => void update({ follow_up_on: date || null })} />
              <span><button className="auth-link" type="button" disabled={busy} onClick={() => quickDate(1)}>Tomorrow</button>
                <button className="auth-link" type="button" disabled={busy} onClick={() => quickDate(7)}>Next week</button></span>
            </div></div>}
            <div><label htmlFor="crm-estimate">Estimated value</label><div className="crm-value-input">
              <input id="crm-estimate" type="number" min="0" step="0.01" placeholder="Amount" value={amount ?? enquiry.estimated_value ?? ''} readOnly={busy}
                onChange={(event) => setAmount(event.target.value)} onBlur={(event) => {
                  if (event.relatedTarget instanceof HTMLElement && event.relatedTarget.id === 'crm-currency') return
                  void saveValue(event.target.value, currency ?? enquiry.currency ?? '')
                }} />
              <input id="crm-currency" aria-label="Currency" placeholder="USD" maxLength={3} value={currency ?? enquiry.currency ?? ''} readOnly={busy}
                onChange={(event) => setCurrency(event.target.value.toUpperCase())} onBlur={(event) => {
                  if (event.relatedTarget instanceof HTMLElement && event.relatedTarget.id === 'crm-estimate') return
                  void saveValue(amount ?? String(enquiry.estimated_value ?? ''), event.target.value)
                }} />
            </div></div>
          </div>
        </section>
        {open && enquiry.proposal_managed && projectLink && <p className="crm-enquiry-handoff">The client’s acceptance of the project proposal marks this enquiry as won.</p>}
        {(open || enquiry.last_contact_outcome) && <section className="management-card crm-enquiry-card" aria-label="Contact history summary">
          <div className="crm-section-header">
            <h3>Latest contact</h3>
            {open && <button type="button" className="management-button" disabled={busy || dirty} onClick={() => showLogContact(true)}>
              Log contact
            </button>}
          </div>
          {enquiry.last_contact_outcome && <p>{contactOutcomeLabel(enquiry.last_contact_outcome)}</p>}
          {open && <p className="crm-muted">{enquiry.follow_up_on
            ? `${enquiry.next_follow_up_action ?? 'Follow-up'} · ${new Date(enquiry.follow_up_on + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
            : 'No follow-up planned'}</p>}
        </section>}
        <DiscoveryQuotes enquiry={enquiry} />
        <details className="management-card crm-enquiry-card crm-drawer-section" open={contactOpen} onToggle={(event) => setContactOpen(event.currentTarget.open)}>
          <summary>Contact and project requirements</summary>
          <form className="crm-fields" onSubmit={async (event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            if (await update(Object.fromEntries(form))) setContactOpen(false)
          }}>
            <EnquiryFields enquiry={enquiry} />
            <button type="submit" className="management-button" disabled={busy}>Save details</button>
          </form>
        </details>
        <label className="crm-field">Notes<textarea rows={3} maxLength={10000} value={notes ?? enquiry.notes} readOnly={busy}
          onChange={(event) => setNotes(event.target.value)} onBlur={async () => {
            if (notes !== undefined && notes !== enquiry.notes && await update({ notes })) setNotes(undefined)
          }} /></label>
        {enquiry.workspace_id && <References enquiry={enquiry} admin={managed.includes(enquiry.workspace_id)} />}
        <section className="crm-drawer-section crm-enquiry-activity" aria-labelledby="enquiry-activity-title">
          <h3 id="enquiry-activity-title">Activity</h3>
          {history.isError && <p role="alert">Could not load activity. <button type="button" className="auth-link" onClick={() => void history.refetch()}>Retry</button></p>}
          {history.data?.events.map((entry) => {
            const actor = entry.actor_id ? history.data.people.get(entry.actor_id) : null
            if (entry.event === 'budget_note') return <div className="crm-activity" key={entry.id}>
              <Avatar name="LIGN" /><p>{entry.detail.body} <small>{relative(entry.created_at)}</small></p>
            </div>
            if (entry.event === 'contact_logged') {
              const nextDate = entry.detail.nextDate
              const portfolio = entry.detail.portfolioUrl
              return <div className="crm-activity" key={entry.id}>
                <Avatar name={actor} />
                <div>
                  <p><strong>{contactOutcomeLabel(entry.detail.outcome)}</strong> <small>{actor || 'LIGN'} · {relative(entry.created_at)}</small></p>
                  {entry.detail.note && <p className="whitespace-pre-wrap break-words">{entry.detail.note}</p>}
                  {typeof portfolio === 'string' && /^https?:\/\//i.test(portfolio) &&
                    <a className="auth-link" href={portfolio} target="_blank" rel="noreferrer noopener">View shared portfolio</a>}
                  <p><small>{nextDate
                    ? `${entry.detail.followUp === 'keep' ? 'Kept: ' : ''}${entry.detail.nextAction ?? 'Follow-up'} · ${new Date(nextDate + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
                    : 'No follow-up planned'}</small></p>
                </div>
              </div>
            }
            if (entry.event === 'follow_up_logged') return <div className="crm-activity" key={entry.id}>
              <Avatar name={actor} /><div>
                <p>{actor || 'LIGN'} logged a follow-up. <small>{relative(entry.created_at)}</small></p>
                {entry.detail.note && <p className="whitespace-pre-wrap break-words">{entry.detail.note}</p>}
              </div>
            </div>
            if (entry.event === 'stage_changed' && (entry.detail.to === 'lost' || entry.detail.from === 'lost')) {
              const nextStage = stageNames[entry.detail.to] ?? entry.detail.to
              const closing = entry.detail.to === 'lost'
              return <div className="crm-activity" key={entry.id}>
                <Avatar name={actor} />
                <div>
                  <p>{actor || 'LIGN'} {closing ? 'marked the enquiry as lost.' : `reopened the enquiry at ${nextStage}.`}
                    <small>{relative(entry.created_at)}</small>
                  </p>
                  {closing && entry.detail.reason && <p className="whitespace-pre-wrap break-words">Reason: {entry.detail.reason}</p>}
                </div>
              </div>
            }
            const quoteMessages: Record<string, string> = {
              details_edited: 'updated the enquiry details',
              project_removed: 'removed the linked project',
              discovery_quote_queued: 'queued discovery quote V' + entry.detail.version + ' for email',
              discovery_quote_withdrawn: 'withdrew discovery quote V' + entry.detail.version,
              discovery_quote_accepted: 'accepted discovery quote V' + entry.detail.version,
              discovery_quote_changes_requested: 'requested changes to discovery quote V' + entry.detail.version,
            }
            const message = quoteMessages[entry.event] ?? (entry.event === 'stage_changed' ? 'changed the stage to ' + (stageNames[entry.detail.to] ?? entry.detail.to)
              : entry.event === 'follow_up_cleared' ? 'cleared the scheduled follow-up when the enquiry closed'
              : entry.event === 'converted' ? (enquiry.proposal_managed ? 'started the project brief for ' : 'converted the enquiry to ') + entry.detail.projectName : 'updated the enquiry')
            return <div className="crm-activity" key={entry.id}><Avatar name={actor} /><p>{actor || (entry.event === 'discovery_quote_accepted' || entry.event === 'discovery_quote_changes_requested' ? 'The recipient' : 'LIGN')} {message}. <small>{relative(entry.created_at)}</small></p></div>
          })}
          <div className="crm-activity">
            <Avatar name={creator ?? 'LIGN'} />
            <div>
              <p>{creationMessage}</p>
              <small>
                {manualSource && manualSource + ' · '}
                <time dateTime={enquiry.created_at} title={absolute(enquiry.created_at)}>{relative(enquiry.created_at)}</time>
              </small>
            </div>
          </div>
        </section>
      </div>
    </Drawer>
    {reopen && <ReopenEnquiry enquiry={enquiry} onClose={() => showReopen(false)} />}
    {logContact && <LogContact enquiry={enquiry} onClose={() => showLogContact(false)} />}
    {createClient && <CreateClientModal org={org} origin={{ kind: 'enquiry', enquiry }} onClose={() => showCreateClient(false)}
      onClient={() => showCreateClient(false)} />}
    {lost && <LostReason busy={busy} onClose={() => showLost(false)} onSubmit={async (reason) => {
      if (await update({ status: 'lost', lost_reason: reason })) showLost(false)
    }} />}
    {convert && destination && <Suspense fallback={null}><NewProject open workspaceId={destination} enquiry={enquiry} originClientName={history.data?.clientName} onOpenChange={showConvert} /></Suspense>}
  </>
}
