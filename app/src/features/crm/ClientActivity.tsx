import { useRef, useState, type FormEvent } from 'react'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleCheck, ClipboardList, Eye, FileText, Package, PenTool, Pin, RotateCcw } from 'lucide-react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { absolute } from '@/lib/formatDate'
import { useConfirm } from '@/ui/dialog'
import { supabase } from '@/lib/supabase'
import { DropdownMenuItem } from '@/ui/dropdown-menu'
import { shortActivityTime } from './clientList'
import type { ClientContact } from './clientRelationshipsQuery'
import { Avatar, MoreActions, Segments } from './controls'
import { crmError, crmRpc, type Client } from './queries'

type WaitingItem = {
  kind: 'brief' | 'proposal' | 'approval' | 'review' | 'release'
  item_id: string; project_name: string; contact_id: string; contact_name: string; item_name: string; version: number | null
  requested_at: string; path: string; days_waiting: number; last_reminded_at: string | null; reminder_queued: boolean; can_remind: boolean
}

const waitingIcons = { brief: FileText, proposal: ClipboardList, approval: PenTool, review: Eye, release: Package }
const day = 86_400_000

export function ClientWaiting({ client }: { client: Client }) {
  const [sending, setSending] = useState<string>()
  const run = useRef(false)
  const cache = useQueryClient()
  const waiting = useQuery({
    queryKey: ['crm', client.organization_id, 'client-waiting', client.id],
    queryFn: () => crmRpc<WaitingItem[]>('crm_client_waiting', { p_client: client.id }),
    refetchInterval: 60_000,
  })
  async function remind(item: WaitingItem) {
    if (run.current) return
    run.current = true
    setSending(item.item_id)
    try {
      await crmRpc('crm_remind_client', { p_client: client.id, p_kind: item.kind, p_item: item.item_id, p_contact: item.contact_id })
      toast.success('Reminder queued')
    } catch (error) {
      const conflict = error && typeof error === 'object' && 'code' in error && error.code === 'PT409'
      toast.error(conflict && 'message' in error ? String(error.message) : crmError(error, 'Could not send a reminder.'))
    } finally {
      await cache.invalidateQueries({ queryKey: ['crm', client.organization_id, 'client-waiting', client.id] })
      run.current = false
      setSending(undefined)
    }
  }

  if (waiting.isError && !waiting.data) return <p className="crm-detail-body" role="alert">Could not load pending requests.{' '}
    <button type="button" className="auth-link" onClick={() => void waiting.refetch()}>Retry</button></p>
  if (!waiting.data?.length) return null
  return <section className="management-card crm-detail-card">
    <header><h2>Waiting on {client.name}</h2><span className="crm-attention-pill">{waiting.data.length}</span></header>
    <ul className="crm-related">{waiting.data.map((item) => {
      const Icon = waitingIcons[item.kind]
      const cooldown = item.reminder_queued || Boolean(item.last_reminded_at && Date.now() - Date.parse(item.last_reminded_at) < day)
      return <li className="crm-waiting-line" key={item.kind + item.item_id + item.contact_id}>
        <span className="crm-waiting-icon"><Icon size={18} aria-hidden="true" /></span>
        <div><strong>{item.item_name}{item.version ? ' V' + item.version : ''}</strong>
          <small>{item.project_name} · waiting on {item.contact_name} · <span className={item.days_waiting > 3 ? 'crm-late-days' : undefined}>
            {item.days_waiting} {item.days_waiting === 1 ? 'day' : 'days'}
          </span></small>
        </div>
        <div className="crm-waiting-actions">
          {item.can_remind && <button type="button" className="management-button" disabled={Boolean(sending || cooldown)}
            title={cooldown ? 'One reminder per request every 24 hours' : undefined} onClick={() => void remind(item)}>
            {sending === item.item_id ? 'Queuing…' : item.reminder_queued ? 'Queued' :
              cooldown && item.last_reminded_at ? 'Reminded ' + shortActivityTime(item.last_reminded_at).toLowerCase() : 'Remind'}
          </button>}
          <Link className="auth-link crm-open-link" to={item.path} aria-label={'Open ' + item.item_name}>Open</Link>
        </div>
      </li>
    })}</ul>
  </section>
}

type TimelineEntry = {
  key: string; type: string; actor: string | null; decision: boolean; actor_name: string; at: string; label: string; path: string; project_name: string | null
  body: string | null; edited: string | null; pinned: boolean; can_edit: boolean; can_delete: boolean
}
const filters = [{ value: 'all', label: 'All' }, { value: 'decisions', label: 'Decisions' }, { value: 'notes', label: 'Notes' }] as const
const actions: Record<string, string> = {
  'project.created': 'created project', 'project.delivered': 'delivered project',
  'brief.request_agreement': 'sent', 'brief.agreed': 'agreed to', 'brief.approver_responded': 'agreed to', 'brief.changes_requested': 'requested changes to',
  'proposal.request_acceptance': 'sent', 'proposal.accepted': 'accepted', 'proposal.changes_requested': 'requested changes to',
  'version.published': 'published design', 'version.shared': 'shared design', 'approval.sent': 'requested approval for',
  'approval.approved': 'approved design', 'approval.rejected': 'declined design',
  'approval.contact_approved': 'approved design', 'approval.contact_rejected': 'declined design', 'approval.responded': 'requested changes to',
  'release.created': 'created release', 'release.finalized': 'issued release', 'release.released': 'issued release', 'release.published': 'issued release',
  'contact.added': 'added contact', 'contact.removed': 'removed contact', 'access.given': 'gave project access to',
  'access.removed': 'removed project access for', 'access.changed': 'changed the project role for',
  'reminder.sent': 'sent a reminder for', 'enquiry.created': 'created enquiry',
  'enquiry.stage_changed': 'updated enquiry', 'enquiry.converted': 'converted enquiry', 'note': 'added a',
}

const agreedEvents = new Set(['brief.agreed', 'brief.approver_responded', 'proposal.accepted', 'approval.approved', 'approval.contact_approved'])

export function ClientTimeline({ client, contacts }: { client: Client; contacts?: ClientContact[] }) {
  const [filter, setFilter] = useState<typeof filters[number]['value']>('all')
  const [expanded, setExpanded] = useState(false)
  const [body, setBody] = useState('')
  const [editing, setEditing] = useState<TimelineEntry>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = useRef(false)
  const note = useRef<HTMLTextAreaElement>(null)
  const composer = useRef<HTMLInputElement>(null)
  const restoreFocus = useRef(false)
  const cache = useQueryClient()
  const confirm = useConfirm()
  const key = ['crm', client.organization_id, 'client-timeline', client.id]
  const activity = useInfiniteQuery({
    queryKey: [...key, filter],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => crmRpc<{ rows: TimelineEntry[]; hasMore: boolean }>('crm_client_timeline', { p_client: client.id, p_filter: filter, p_page: pageParam }),
    getNextPageParam: (last, pages) => last.hasMore ? pages.length : undefined,
  })
  const contactIds = contacts?.map(({ id }) => id) ?? []
  const contactActors = useQuery({
    queryKey: ['crm', client.organization_id, 'client-contact-actors', contactIds],
    enabled: contactIds.length > 0,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('stakeholders').select('user_id').in('crm_contact_id', contactIds).not('user_id', 'is', null).abortSignal(signal)
      if (error) throw error
      return new Set(data.map(({ user_id }) => user_id))
    },
  })
  const rows = [...new Map(activity.data?.pages.flatMap((page) => page.rows).map((row) => [row.key, row])).values()]
  function cancel(restore = false) {
    setExpanded(false)
    setEditing(undefined)
    setBody('')
    setError('')
    if (restore) requestAnimationFrame(() => {
      if (!composer.current) return
      restoreFocus.current = true
      composer.current.focus()
      restoreFocus.current = false
    })
  }
  function openComposer(entry?: TimelineEntry) {
    setEditing(entry)
    setBody(entry?.body ?? '')
    setError('')
    setExpanded(true)
    requestAnimationFrame(() => { note.current?.scrollIntoView({ block: 'nearest' }); note.current?.focus({ preventScroll: true }) })
  }

  async function change(action: 'add' | 'edit' | 'delete' | 'pin', entry?: TimelineEntry) {
    if (run.current) return
    run.current = true
    setBusy(true)
    setError('')
    try {
      await crmRpc('crm_change_client_note', { p_client: client.id, p_note: entry?.key ?? null, p_action: action, p_body: body })
      if (action === 'add' || action === 'edit' || (action === 'delete' && editing?.key === entry?.key)) {
        cancel()
      }
      await cache.invalidateQueries({ queryKey: key })
    } catch (error) {
      setError(crmError(error, 'Could not update the note.'))
    } finally {
      run.current = false
      setBusy(false)
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (body.trim()) void change(editing ? 'edit' : 'add', editing)
  }

  return <section className="management-card crm-detail-card crm-timeline">
    <header><h2>Activity</h2><Segments label="Client activity" value={filter} options={filters} select={setFilter} /></header>
    {filter !== 'decisions' && <form className="crm-detail-body crm-note-composer" onSubmit={save}>
      {expanded ? <>
        <textarea ref={note} className="crm-notes" aria-label={editing ? 'Edit note' : 'Add a note'} placeholder="Add a note…"
          rows={3} maxLength={5000} value={body} onChange={(event) => setBody(event.target.value)} readOnly={busy} />
        <div className="crm-note-actions">
          <button type="button" className="management-text-button" disabled={busy} onClick={() => cancel(true)}>Cancel</button>
          <button type="submit" className="management-button management-primary" disabled={busy || !body.trim() || body.length > 5000}>Save note</button>
        </div>
      </> : <input ref={composer} className="crm-notes" aria-label="Add a note" placeholder="Add a note…" readOnly
        onFocus={() => { if (!restoreFocus.current) openComposer() }}
        onClick={() => openComposer()} onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openComposer() }
        }} />}
    </form>}
    {error && <p className="crm-detail-body crm-error" role="alert">{error}</p>}
    {activity.isPending ? <p className="crm-detail-body" role="status">Loading activity…</p>
      : activity.isError && !rows.length ? <p className="crm-detail-body" role="alert">Could not load activity. <button type="button" className="auth-link" onClick={() => void activity.refetch()}>Retry</button></p>
      : !rows.length ? <p className="crm-detail-body">{filter === 'notes' ? 'No notes yet.' : filter === 'decisions' ? 'No decisions yet.' : 'No activity yet.'}</p>
      : <ul className="crm-related">{rows.map((entry) => {
        const time = <time dateTime={entry.at} title={absolute(entry.at)}>{shortActivityTime(entry.at)}</time>
        const identity = entry.actor
          ? <Avatar name={entry.actor_name} />
          : <span className="crm-lign-mark" aria-label="LIGN" role="img">lign<span>.</span></span>
        return <li key={entry.key} className="crm-timeline-line" data-note={entry.type === 'note'}
          data-external={Boolean(entry.actor && contactActors.data?.has(entry.actor))} id={entry.type === 'note' ? 'client-note-' + entry.key : undefined}>
          {entry.type === 'note' ? <div className="crm-timeline-note">
            <div className="crm-timeline-note-header">
              {identity}<strong>{entry.actor_name}</strong>{entry.pinned && <Pin size={14} aria-label="Pinned note" />}
              <small>{time}{entry.edited && ' · Edited'}</small>
              {entry.can_delete && <MoreActions label={'Actions for note by ' + entry.actor_name} menuClassName="crm-client-row-menu">
                {entry.can_edit && <DropdownMenuItem disabled={busy} onSelect={() => openComposer(entry)}>Edit</DropdownMenuItem>}
                <DropdownMenuItem disabled={busy} onSelect={() => void change('pin', entry)}>{entry.pinned ? 'Unpin' : 'Pin'}</DropdownMenuItem>
                <DropdownMenuItem className="crm-client-delete" disabled={busy} onSelect={async () => {
                  if (await confirm({ title: 'Delete note?', description: 'This permanently removes the note from the client’s activity.', confirmLabel: 'Delete note', tone: 'danger' })) {
                    void change('delete', entry)
                  }
                }}>Delete</DropdownMenuItem>
              </MoreActions>}
            </div>
            <p>{entry.body}</p>
          </div> : <>
            <span className="crm-timeline-avatar">{identity}
              {entry.decision && (agreedEvents.has(entry.type)
                ? <CircleCheck className="crm-decision-icon" data-positive="true" size={14} aria-label="Agreed or approved" />
                : <RotateCcw className="crm-decision-icon" size={14} aria-label="Changes requested or declined" />)}
            </span>
            <div><strong>{entry.actor_name}</strong> {actions[entry.type] ?? 'updated'}{' '}
              {entry.path.startsWith('#') ? <a className="crm-event-object" href={entry.path}>{entry.label}</a>
                : <Link className="crm-event-object" to={entry.path}>{entry.label}</Link>}
              {entry.project_name && entry.type !== 'project.created' && entry.type !== 'project.delivered' && <span className="crm-event-project"> · {entry.project_name}</span>}
            </div>
            <small>{time}</small>
          </>}
        </li>
      })}</ul>}
    {activity.hasNextPage && <div className="crm-detail-body crm-timeline-more">
      <button type="button" className="auth-link" disabled={activity.isFetchingNextPage} onClick={() => void activity.fetchNextPage()}>
        {activity.isFetchingNextPage ? 'Loading…' : 'Show more'}
      </button>
      {activity.isFetchNextPageError && <p role="alert">Could not load more activity.</p>}
    </div>}
  </section>
}
