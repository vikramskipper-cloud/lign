import { useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { absolute, relative } from '@/lib/formatDate'
import { useConfirm } from '@/ui/dialog'
import { Segments } from './controls'
import { crmError, crmRpc, type Client } from './queries'

type WaitingItem = {
  kind: 'brief' | 'proposal' | 'approval' | 'review' | 'release'
  item_id: string; project_name: string; contact_id: string; contact_name: string; item_name: string; version: number | null
  requested_at: string; path: string; days_waiting: number; last_reminded_at: string | null; reminder_queued: boolean; can_remind: boolean
}

const waitingKind: Record<WaitingItem['kind'], string> = {
  brief: 'Brief agreement', proposal: 'Proposal acceptance', approval: 'Design approval', review: 'Design review', release: 'Release',
}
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

  return <section className="management-card crm-detail-card">
    <header><h2>Waiting on client</h2></header>
    {waiting.isError ? <div className="crm-detail-body" role="alert">Could not load pending requests. <button type="button" onClick={() => void waiting.refetch()}>Retry</button></div>
      : waiting.isPending ? <p className="crm-detail-body" role="status">Loading pending requests…</p>
      : waiting.data.length === 0 ? <p className="crm-detail-body">No responses are due from this client.</p>
      : <ul className="crm-related">{waiting.data.map((item) => {
        const cooldown = item.reminder_queued || Boolean(item.last_reminded_at && Date.now() - Date.parse(item.last_reminded_at) < day)
        return <li key={item.kind + item.item_id + item.contact_id}>
          <div>
            <Link className="auth-link" to={item.path}>{item.item_name}{item.version ? ' V' + item.version : ''}</Link>
            <div><small>{waitingKind[item.kind]} · {item.project_name} · {item.contact_name}</small></div>
            <small>Requested <time dateTime={item.requested_at}>{absolute(item.requested_at)}</time> · {item.days_waiting === 0
              ? 'Less than a day' : item.days_waiting + (item.days_waiting === 1 ? ' day waiting' : ' days waiting')}</small>
          </div>
          {item.can_remind && <button type="button" className="management-button" disabled={Boolean(sending || cooldown)}
            title={cooldown ? 'One reminder per request every 24 hours' : undefined} onClick={() => void remind(item)}>
            {sending === item.item_id ? 'Queuing…' : item.reminder_queued ? 'Queued' : cooldown ? 'Reminded' : 'Remind'}
          </button>}
        </li>
      })}</ul>}
  </section>
}

type TimelineEntry = {
  key: string; type: string; actor_name: string; at: string; label: string; path: string; project_name: string | null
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

export function ClientTimeline({ client }: { client: Client }) {
  const [filter, setFilter] = useState<typeof filters[number]['value']>('all')
  const [page, setPage] = useState(0)
  const [body, setBody] = useState('')
  const [editing, setEditing] = useState<TimelineEntry>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = useRef(false)
  const note = useRef<HTMLTextAreaElement>(null)
  const cache = useQueryClient()
  const confirm = useConfirm()
  const key = ['crm', client.organization_id, 'client-timeline', client.id]
  const activity = useQuery({
    queryKey: [...key, filter, page],
    queryFn: () => crmRpc<{ rows: TimelineEntry[]; hasMore: boolean }>('crm_client_timeline', { p_client: client.id, p_filter: filter, p_page: page }),
  })

  async function change(action: 'add' | 'edit' | 'delete' | 'pin', entry?: TimelineEntry) {
    if (run.current) return
    run.current = true
    setBusy(true)
    setError('')
    try {
      await crmRpc('crm_change_client_note', { p_client: client.id, p_note: entry?.key ?? null, p_action: action, p_body: body })
      if (action === 'add' || action === 'edit' || (action === 'delete' && editing?.key === entry?.key)) {
        setBody('')
        setEditing(undefined)
      }
      if (action === 'add' || action === 'pin') setPage(0)
      if (action === 'delete' && activity.data?.rows.length === 1) setPage(Math.max(0, page - 1))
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

  return <section className="management-card crm-detail-card">
    <header><h2>Activity</h2><Segments label="Client activity" value={filter} options={filters} select={(value) => { setFilter(value); setPage(0) }} /></header>
    {filter !== 'decisions' && <form className="crm-detail-body" onSubmit={save}>
      <label className="crm-field">{editing ? 'Edit note' : 'Internal note'}
        <textarea ref={note} className="crm-notes" rows={3} maxLength={5000} value={body} onChange={(event) => setBody(event.target.value)} readOnly={busy} />
      </label>
      <button type="submit" className="management-button" disabled={busy || !body.trim() || body.length > 5000}>{editing ? 'Save note' : 'Add note'}</button>
      {editing && <button type="button" className="management-text-button" onClick={() => { setEditing(undefined); setBody(''); setError('') }}>Cancel edit</button>}
    </form>}
    {error && <p className="crm-detail-body crm-error" role="alert">{error}</p>}
    {activity.isError ? <p className="crm-detail-body" role="alert">Could not load activity. <button type="button" onClick={() => void activity.refetch()}>Retry</button></p>
      : activity.isPending ? <p className="crm-detail-body" role="status">Loading activity…</p>
      : activity.data.rows.length === 0 ? <p className="crm-detail-body">{filter === 'notes' ? 'No notes yet.' : filter === 'decisions' ? 'No decisions yet.' : 'No activity yet.'}</p>
      : <ul className="crm-related">{activity.data.rows.map((entry) => <li key={entry.key} id={entry.type === 'note' ? 'client-note-' + entry.key : undefined}>
        <div>
          <div><strong>{entry.actor_name}</strong> {actions[entry.type] ?? 'updated'}{' '}
            {entry.path.startsWith('#') ? <a className="auth-link" href={entry.path}>{entry.label.toLowerCase() === 'note' ? 'note' : entry.label}</a>
              : <Link className="auth-link" to={entry.path}>{entry.label}</Link>}
            {entry.pinned && ' · Pinned'}</div>
          <small>{entry.project_name && entry.type !== 'project.created' && entry.type !== 'project.delivered' && entry.project_name + ' · '}
            <time dateTime={entry.at} title={absolute(entry.at)}>{relative(entry.at)}</time>{entry.edited && ' · Edited'}</small>
          {entry.body !== null && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{entry.body}</p>}
          {entry.can_edit && <button type="button" className="management-text-button" disabled={busy}
            onClick={() => { setEditing(entry); setBody(entry.body ?? ''); setError(''); note.current?.focus() }}>Edit note</button>}
          {entry.can_delete && <>
            <button type="button" className="management-text-button" disabled={busy}
              onClick={() => void change('pin', entry)}>{entry.pinned ? 'Unpin note' : 'Pin note'}</button>
            <button type="button" className="management-text-button" disabled={busy} onClick={async () => {
              if (await confirm({ title: 'Delete note?', description: 'This permanently removes the note from the client’s activity.', confirmLabel: 'Delete note', tone: 'danger' })) {
                void change('delete', entry)
              }
            }}>Delete note</button>
          </>}
        </div>
      </li>)}</ul>}
    {(page > 0 || activity.data?.hasMore) && <div className="crm-detail-body">
      <button type="button" className="management-button" disabled={page === 0 || activity.isPending} onClick={() => setPage(page - 1)}>Previous</button>{' '}
      <span>Page {page + 1}</span>{' '}
      <button type="button" className="management-button" disabled={!activity.data?.hasMore} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </section>
}
