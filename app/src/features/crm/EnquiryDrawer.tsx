import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { ArrowLeft, ArrowRight, Maximize2 } from 'lucide-react'
import { toast } from 'sonner'
import { Drawer, useConfirm, useCopyLinkDialog } from '@/ui/dialog'
import { DropdownMenuItem } from '@/ui/dropdown-menu'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { studioDisciplines, useOrganizationDesignProfile } from '@/features/organization/designProfile'
import { defaultRegional, useStudioPreferences } from '@/features/organization/preferences'
import { useWorkspaceMemberOptions } from '@/features/projects/newProject'
import { useProjectWorkspace } from '@/features/projects/projectWorkspace'
import type { WorkspaceRow } from '@/shell/queries'
import { CrmSelect, MoreActions, ProjectStageIndicator, Segments, StagePill } from './controls'
import { CreateClientModal } from './CreateClientModal'
import { canPrepareDiscoveryQuote, DiscoveryQuotes, useDiscoveryQuoteList } from './DiscoveryQuotes'
import { EnquiryStageNote } from './EnquiryStageNote'
import { MarkEnquiryJunk } from './MarkEnquiryJunk'
import { LostReason } from './LostReason'
import { LogContact, type ContactKind, type Touchpoint } from './LogContact'
import { FollowUpDialog } from './FollowUpDialog'
import { enquirySourceLabels, useEnquiryAssignees } from './enquiryFormQueries'
import { contactOutcomeLabel, enquiryProjectDestination, enquiryStageAction, followUpDateLabel, followUpStatus, formatEnquiryListValue, isOpen, saveEnquiryChanges, stageFollowsProject, useEnquiryToday } from './enquiryPresentation'
import { EnquiryDetails, InlineText } from './EnquiryDetails'
import { ContactComposer, EnquiryActivity, type EnquiryEvent } from './EnquiryActivity'
import { crmError, crmRpc, stages, useEnquiryProjectSummaries, type Enquiry, type Stage } from './queries'
import './enquiryDrawer.css'

const NewProject = lazy(() => import('@/features/projects/NewProjectDialog').then((module) => ({ default: module.NewProjectDialog })))
const tabChoices = [{ value: 'activity', label: 'Activity' }, { value: 'details', label: 'Details' }] as const
const stageOptions = stages.map(([value, label]) => ({ value, label, icon: <span className="crm-nd-stage-dot" data-stage={value} /> }))

export function EnquiryDrawer({ enquiry, org, workspace, workspaces, managed, admin, close, convertInitially = false, planFollowUpInitially = false, fullPage, expand }: {
  enquiry: Enquiry; org: string; workspace: string; workspaces: WorkspaceRow[]; managed: string[]; admin: boolean; close: () => void
  convertInitially?: boolean; planFollowUpInitially?: boolean; fullPage: boolean; expand: () => void
}) {
  const headerFocus = useRef<HTMLDivElement>(null)
  const tabId = useId()
  const cache = useQueryClient()
  const confirm = useConfirm()
  const showCopy = useCopyLinkDialog()
  const { user } = useSession()
  const [tab, setTab] = useState<'activity' | 'details'>('activity')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [lost, showLost] = useState(false)
  const [markJunk, showMarkJunk] = useState(false)
  const [restore, showRestore] = useState(false)
  const [stageNote, showStageNote] = useState<'won' | 'correct'>()
  const [contactForStage, setContactForStage] = useState(false)
  const [reopen, showReopen] = useState(false)
  const [composeQuote, setComposeQuote] = useState(false)
  const [contactKind, setContactKind] = useState<ContactKind>()
  const [editingContact, setEditingContact] = useState<Touchpoint>()
  const [planningFollowUp, setPlanningFollowUp] = useState(false)
  const openPlanner = planFollowUpInitially && !enquiry.junked_at && isOpen(enquiry.status) && !enquiry.follow_up_on
  useEffect(() => {
    if (!openPlanner) return
    // Let the drawer register first so the planner becomes the active dialog.
    const frame = requestAnimationFrame(() => setPlanningFollowUp(true))
    return () => cancelAnimationFrame(frame)
  }, [openPlanner])
  const [convert, showConvert] = useState(convertInitially && !enquiry.converted_at)
  const [createClient, showCreateClient] = useState(false)
  const running = useRef(false)
  const junk = Boolean(enquiry.junked_at)
  const open = !junk && isOpen(enquiry.status)
  const regional = useStudioPreferences(org).data?.regional
  const today = useEnquiryToday(org)
  const members = useWorkspaceMemberOptions(enquiry.workspace_id ?? undefined)
  const assignees = useEnquiryAssignees(org)
  const assignedUser = enquiry.assigned_user_id ?? members.data?.find(({ memberId }) => memberId === enquiry.assigned_member_id)?.userId ?? ''
  const history = useQuery({
    queryKey: ['crm', 'enquiry-activity', enquiry.id, enquiry.client_id, enquiry.created_by],
    queryFn: async () => {
      const [events, linkedClient] = await Promise.all([
        supabase.from('crm_history').select('id,event,detail,created_at,actor_id,follow_up_state')
          .eq('enquiry_id', enquiry.id).neq('event', 'follow_up_baseline').order('id', { ascending: false }),
        enquiry.client_id ? supabase.from('crm_clients').select('name').eq('id', enquiry.client_id).maybeSingle() : null,
      ])
      if (events.error) throw events.error
      const actors = [...new Set([enquiry.created_by, ...events.data.map((entry) => entry.actor_id)].filter((id): id is string => Boolean(id)))]
      const people = actors.length ? (await supabase.from('profiles').select('id,display_name').in('id', actors)).data : []
      return { events: events.data as EnquiryEvent[], clientName: linkedClient?.data?.name,
        people: new Map(people?.map((person) => [person.id, person.display_name])) }
    },
  })
  const quote = useDiscoveryQuoteList(enquiry)
  const canPrepareQuote = open && quote.isSuccess && canPrepareDiscoveryQuote(quote.data)
  const junkBlock = enquiry.project_id || enquiry.converted_at || enquiry.status === 'won'
    ? 'Won enquiries and enquiries linked to projects can’t be marked as junk.'
    : quote.data?.some(({ status }) => status === 'queued' || status === 'pending' || status === 'accepted')
      ? 'This enquiry has an active or accepted discovery quote.' : ''
  const design = useOrganizationDesignProfile(org)
  const disciplines = studioDisciplines(design.data)
  const discipline = disciplines.catalog.find(({ id }) => id === enquiry.project_type)?.label ?? enquiry.intake_project_type
  const preferred = enquiry.workspace_id && managed.includes(enquiry.workspace_id) ? enquiry.workspace_id : workspace
  const destination = useProjectWorkspace(org, workspaces.filter(({ id }) => managed.includes(id)), preferred)
  const projectId = enquiry.project_id
  const projects = useEnquiryProjectSummaries(org, projectId ? [projectId] : [])
  const linkedProject = enquiryProjectDestination(enquiry, projectId ? projects.data?.get(projectId)?.hasProposal : false)

  async function refresh() {
    await Promise.all(['crm', 'notification', 'project', 'projects', 'project-portfolio', 'home'].map((key) => cache.invalidateQueries({ queryKey: [key] })))
  }
  async function update(changes: Record<string, unknown>, target = enquiry.workspace_id) {
    if (running.current) return false
    running.current = true
    setBusy(true)
    setError('')
    try {
      await saveEnquiryChanges(enquiry, changes, target)
      await refresh()
      return true
    } catch (failure) {
      if (failure && typeof failure === 'object' && 'code' in failure && failure.code === 'PT409') await refresh()
      setError(crmError(failure, 'Could not save this enquiry.'))
    } finally { running.current = false; setBusy(false) }
    return false
  }

  function stageTo(next: Stage) {
    setError('')
    const action = enquiryStageAction(enquiry, next, Boolean(destination))
    if (action === 'lost') showLost(true)
    if (action === 'won' || action === 'correct') showStageNote(action)
    if (action === 'contact') { setContactForStage(true); setContactKind('call') }
    if (action === 'brief') showConvert(true)
  }
  async function deleteContact(contact: Touchpoint) {
    const noun = contact.detail.kind === 'note' ? 'note' : 'contact entry'
    if (!await confirm({ title: 'Delete ' + noun + '?', description: 'This removes the entry from Activity.', confirmLabel: 'Delete ' + noun, tone: 'danger' })) return
    setBusy(true)
    setError('')
    try {
      await crmRpc('crm_change_touchpoint', {
        p_enquiry: enquiry.id, p_expected: enquiry.updated_at, p_touchpoint: contact.id, p_change: 'delete', p_data: {},
      })
      await refresh()
    } catch (failure) { setError(crmError(failure, 'Could not delete the entry.')) }
    finally { setBusy(false) }
  }
  async function moveToJunk(reason: string) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      await crmRpc('crm_manage_enquiry_junk', {
        p_enquiry: enquiry.id, p_expected: enquiry.updated_at, p_action: 'mark', p_reason: reason,
      })
      showMarkJunk(false)
      await refresh()
      toast.success('Enquiry moved to Junk')
    } catch (failure) {
      if (failure && typeof failure === 'object' && 'code' in failure && failure.code === 'PT409') await refresh()
      setError(crmError(failure, 'Could not mark this enquiry as junk.'))
    } finally { running.current = false; setBusy(false) }
  }

  async function deleteEnquiry() {
    if (!await confirm({ title: 'Permanently delete this enquiry?', description: 'This removes the enquiry and its history. This action cannot be undone.', confirmLabel: 'Delete permanently', tone: 'danger' })) return
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      await crmRpc('crm_manage_record', { p_org: org, p_kind: 'enquiry', p_id: enquiry.id, p_action: 'delete', p_target: null })
      close()
      await refresh()
      toast.success('Enquiry deleted')
    } catch (failure) { setError(crmError(failure, 'Could not delete this enquiry.')) }
    finally { running.current = false; setBusy(false) }
  }
  async function copyEmail() {
    if (!enquiry.email) return
    try { await navigator.clipboard.writeText(enquiry.email); toast.success('Email copied') }
    catch { showCopy(enquiry.email) }
  }

  const titleKey = enquiry.company ? 'company' : 'name'
  const title = <InlineText heading label={enquiry.company ? 'Company name' : 'Contact name'} value={enquiry.company || enquiry.name}
    save={(value) => update({ [titleKey]: value })} required max={enquiry.company ? 160 : 120} disabled={busy || junk} />
  const meta = [
    enquiry.company && enquiry.name !== enquiry.company ? enquiry.name : null, discipline, enquiry.intake_location,
    enquirySourceLabels[enquiry.source] ? 'via ' + enquirySourceLabels[enquiry.source] : null,
    formatEnquiryListValue(enquiry.estimated_value, enquiry.currency ?? regional?.currency ?? defaultRegional.currency),
  ].filter(Boolean).join(' · ')
  const followUp = followUpStatus(enquiry.follow_up_on, today)
  const due = followUp === 'overdue' || followUp === 'due_today'
  const daysLate = enquiry.follow_up_on ? (Date.parse(today) - Date.parse(enquiry.follow_up_on)) / 86400000 : 0
  const action = enquiry.next_follow_up_action
  const banner = followUp === 'overdue' ? `Follow-up overdue by ${daysLate} ${daysLate === 1 ? 'day' : 'days'}`
    : followUp === 'due_today' ? 'Follow-up due today'
      : enquiry.follow_up_on ? `Next: ${action ?? 'Follow-up'} · ${followUpDateLabel(enquiry.follow_up_on)}` : 'No follow-up planned'
  const latestContact = contactOutcomeLabel(enquiry.last_contact_outcome)
  const header = <>
    {!fullPage && <button type="button" className="crm-nd-expand crm-icon-button" aria-label="Open full page" title="Open full page"
      onClick={expand} disabled={busy}><Maximize2 size={17} aria-hidden="true" /></button>}
    {meta && <p className="crm-nd-meta">{meta}</p>}
    <div className="crm-nd-stage-row" ref={headerFocus} tabIndex={-1}>
      {junk ? <span className="crm-stage">Junk</span> : enquiry.converted_at || !open ? <span className="crm-stage-with-project"><StagePill stage={enquiry.status} />
        {stageFollowsProject(enquiry) && <ProjectStageIndicator />}</span> : <CrmSelect label="Stage" value={enquiry.status}
        options={stageOptions.filter(({ value }) => value === enquiry.status || enquiryStageAction(enquiry, value, Boolean(destination)))} showSelectedIcon className="crm-nd-stage-select" onChange={stageTo} disabled={busy} />}
      <MoreActions label="Enquiry actions">
        {linkedProject && <DropdownMenuItem asChild><Link to={linkedProject.path}>{linkedProject.label}</Link></DropdownMenuItem>}
        <DropdownMenuItem disabled={!canPrepareQuote || busy} onSelect={() => setComposeQuote(true)}>Prepare discovery quote</DropdownMenuItem>
        <DropdownMenuItem disabled={!enquiry.email} onSelect={() => void copyEmail()}>Copy email</DropdownMenuItem>
        {!junk && (admin || enquiry.created_by === user?.id) && <DropdownMenuItem
          disabled={busy || !quote.isSuccess || Boolean(junkBlock)} title={junkBlock || undefined}
          onSelect={() => { setError(''); showMarkJunk(true) }}>Mark as junk</DropdownMenuItem>}
        {junk && admin && <DropdownMenuItem disabled={busy} onSelect={() => void deleteEnquiry()}>Delete permanently</DropdownMenuItem>}
      </MoreActions>
    </div>
    {junk && <p className="crm-enquiry-handoff">Marked as junk · {enquiry.junk_reason}</p>}
    {!junk && enquiry.stage_review_reason && <p className="crm-enquiry-handoff" role="status">Stage needs review · {enquiry.stage_review_reason}</p>}
    {open && <div className="crm-nd-banner" data-state={followUp}>
      <div><span>{banner}{due && action ? ' · ' + action : ''}</span>
        {latestContact && <small className="crm-nd-banner-contact">Last contact · {latestContact}</small>}
      </div>
      <button type="button" className={due ? 'management-button management-primary' : 'auth-link'} disabled={busy}
        onClick={() => due ? setContactKind('call') : setPlanningFollowUp(true)}>
        {due ? 'Log follow-up' : followUp === 'upcoming' ? 'Reschedule' : 'Plan one'}
      </button>
    </div>}
    <Segments label="Enquiry views" value={tab} select={setTab} options={tabChoices} panelId={tabId} />
  </>
  const footer = <>
    {junk && admin && <button type="button" data-modal-primary disabled={busy} onClick={() => showRestore(true)}>Restore</button>}
    {open && <button type="button" className="crm-enquiry-loss-action" disabled={busy} onClick={() => { setError(''); showLost(true) }}>Mark as lost</button>}
    {enquiry.status === 'won' && enquiry.converted_at && <span className="crm-nd-footer-note">Converted {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(enquiry.converted_at))}</span>}
    {!junk && enquiry.status === 'lost' && enquiry.lost_reason && <span className="crm-nd-footer-note">{enquiry.lost_reason}</span>}
    {linkedProject && enquiry.status !== 'lost' && <Link className="management-button" data-modal-primary={!open || undefined} to={linkedProject.path}>{linkedProject.label} <ArrowRight size={14} aria-hidden="true" /></Link>}
    {!junk && (enquiry.status === 'lost' || enquiry.status === 'won' && !enquiry.converted_at) && <button type="button" disabled={busy} data-modal-primary onClick={() => showReopen(true)}>Reopen</button>}
    {open && !enquiry.converted_at && !enquiry.project_id && <button type="button" data-modal-primary disabled={!destination || busy} onClick={() => showConvert(true)}>
      Start project brief <ArrowRight size={15} aria-hidden="true" />
    </button>}
    {!junk && enquiry.status === 'won' && !enquiry.converted_at && <button type="button" disabled={!destination || busy} onClick={() => showConvert(true)}>Start project brief <ArrowRight size={14} /></button>}
  </>
  const body = <div className="crm-nd-body" id={tabId} role="tabpanel" aria-labelledby={tabId + '-' + tab}>
    {error && <p className="crm-error" role="alert">{error}</p>}
    {tab === 'activity' ? <>
      {!junk && <ContactComposer open={open} busy={busy} start={setContactKind} />}
      <DiscoveryQuotes enquiry={enquiry} query={quote} compose={composeQuote} setCompose={setComposeQuote} showRow />
      {open && enquiry.proposal_managed && linkedProject && <p className="crm-enquiry-handoff">The client’s acceptance of the project proposal marks this enquiry as won.</p>}
      {history.isError && <p role="alert">Could not load activity. <button type="button" className="auth-link" onClick={() => void history.refetch()}>Retry</button></p>}
      <EnquiryActivity enquiry={enquiry} events={history.data?.events ?? []} getAuthor={(id) => id ? history.data?.people.get(id) : undefined}
        userId={user?.id} admin={admin} busy={busy} locked={junk} onEdit={setEditingContact} onDelete={deleteContact} />
    </> : <>
      <DiscoveryQuotes enquiry={enquiry} query={quote} compose={composeQuote} setCompose={setComposeQuote} showRow={false} />
      <EnquiryDetails enquiry={enquiry} clientName={history.data?.clientName} workspaces={workspaces} discipline={discipline}
        projectTypes={disciplines.active.map(({ id, label }) => ({ value: id, label }))}
        assignees={assignees.data?.assignees ?? []} assignedUser={assignedUser}
        allowUnassigned={Boolean(assignees.data && !assignees.data.soleAssigneeId)} canManageFiles={!junk && managed.includes(enquiry.workspace_id ?? '')}
        save={update} busy={busy || junk} createClient={() => showCreateClient(true)} />
    </>}
  </div>
  return <>
    {fullPage ? <article className="crm-nd-full">
      <header><button type="button" className="auth-link crm-nd-back" onClick={close} disabled={busy}><ArrowLeft size={16} />Enquiries</button>
        <h1 className="modal-title">{title}</h1>{header}</header>
      {body}<footer className="modal-footer">{footer}</footer>
    </article> : <Drawer open={!convert} width={560} title={title} onClose={close} dismissDisabled={busy}
      initialFocusRef={headerFocus}
      onEscapeKeyDown={(event) => {
        if (event.target instanceof Element && event.target.closest('[data-enquiry-estimate-editor]')) event.preventDefault()
      }} className="lign-warm crm-modal crm-enquiry-drawer crm-nd-drawer"
      headerActions={header} footer={footer}>{body}</Drawer>}
    {markJunk && <MarkEnquiryJunk busy={busy} error={error} onClose={() => showMarkJunk(false)} onSubmit={moveToJunk} />}
    {restore && <FollowUpDialog restore enquiry={enquiry} onClose={() => showRestore(false)} />}
    {reopen && <FollowUpDialog reopen enquiry={enquiry} onClose={() => showReopen(false)} />}
    {planningFollowUp && <FollowUpDialog enquiry={enquiry} onClose={() => setPlanningFollowUp(false)} />}
    {editingContact && <LogContact enquiry={enquiry} touchpoint={editingContact} onClose={() => setEditingContact(undefined)} />}
    {contactKind && <LogContact enquiry={enquiry} initialKind={contactKind} advanceToContacted={contactForStage}
      onClose={() => { setContactForStage(false); setContactKind(undefined) }} />}
    {createClient && <CreateClientModal org={org} origin={{ kind: 'enquiry', enquiry }} onClose={() => showCreateClient(false)}
      onClient={() => showCreateClient(false)} />}
    {lost && <LostReason enquiry={enquiry} busy={busy} error={error} onClose={() => showLost(false)} onSubmit={async (reason, closeProject) => {
      if (await update({ status: 'lost', lost_reason: reason, close_linked_project: closeProject })) showLost(false)
    }} />}
    {stageNote && <EnquiryStageNote kind={stageNote} busy={busy} error={error} onClose={() => showStageNote(undefined)}
      onSubmit={async (note) => {
        if (await update({ status: stageNote === 'won' ? 'won' : 'new', stage_note: note })) showStageNote(undefined)
      }} />}
    {!junk && convert && destination && <Suspense fallback={null}><NewProject open workspaceId={destination} enquiry={enquiry}
      originClientName={history.data?.clientName} onOpenChange={showConvert} onCancel={convertInitially ? close : undefined} /></Suspense>}
  </>
}
