import { profileInitials } from '@/lib/profileInitials'
import { Link, useNavigate } from 'react-router'
import { Archive, Check, Mail } from 'lucide-react'
import { absolute, relative } from '@/lib/formatDate'
import type { Notification } from './types'
import {
  updateHref,
  updateSentence,
  updateTypeLabel,
} from './inboxModel'
export type UpdateAction = 'read' | 'unread' | 'archive' | 'all'
export function InboxUpdateRow({
  notification: n,
  orgId,
  projectName,
  busy,
  highlight,
  onAction,
}: {
  notification: Notification
  orgId: string
  projectName: string
  busy: boolean
  highlight: boolean
  onAction: (action: UpdateAction, id?: string) => Promise<boolean>
}) {
  const navigate = useNavigate(),
    unread = n.read_at === null,
    sentence = updateSentence(n),
    to = updateHref(n, orgId),
    actor = n.payload?.actor_display_name?.trim() || 'LIGN'
  return (
    <li
      className={
        'inbox-update-row' +
        (unread ? ' is-unread' : '') +
        (highlight ? ' is-highlighted' : '')
      }
      id={'notification-' + n.id}
    >
      <span
        className={'inbox-unread-dot' + (unread ? ' visible' : '')}
        aria-label={unread ? 'Unread' : undefined}
      />
      <span className="inbox-avatar" aria-hidden="true">
        {profileInitials(actor)}
      </span>
      <Link
        className="inbox-update-link"
        to={to}
        onClick={async (e) => {
          if (!unread) return
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
            void onAction('read', n.id)
            return
          }
          e.preventDefault()
          if (!busy && (await onAction('read', n.id))) navigate(to)
        }}
        onAuxClick={(e) => {
          if (e.button === 1 && unread) void onAction('read', n.id)
        }}
      >
        <span className="inbox-update-sentence">{sentence}</span>
        <span className="inbox-update-meta">
          {projectName} · {updateTypeLabel(n)}
          {['critical', 'high'].includes(n.priority) && (
            <span className="inbox-high-priority"> · High priority</span>
          )}
        </span>
      </Link>
      <time
        className="inbox-update-time"
        dateTime={n.created_at}
        title={absolute(n.created_at)}
      >
        {relative(n.created_at)}
      </time>
      <div className="inbox-row-actions">
        <button
          type="button"
          className="inbox-icon-button"
          aria-label={unread ? 'Mark read' : 'Mark unread'}
          title={unread ? 'Mark read' : 'Mark unread'}
          disabled={busy}
          onClick={() => void onAction(unread ? 'read' : 'unread', n.id)}
        >
          {unread ? (
            <Check size={17} aria-hidden="true" />
          ) : (
            <Mail size={17} aria-hidden="true" />
          )}
        </button>
        {!n.archived_at && (
          <button
            type="button"
            className="inbox-icon-button"
            aria-label="Archive"
            title="Archive"
            disabled={busy}
            onClick={() => void onAction('archive', n.id)}
          >
            <Archive size={17} aria-hidden="true" />
          </button>
        )}
      </div>
    </li>
  )
}
