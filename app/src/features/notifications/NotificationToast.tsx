import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { X } from 'lucide-react'
import { notificationHref, type DrawerNotification } from './drawerModel'
import { NotificationAvatar, NotificationSentence } from './NotificationPresentation'

export default function NotificationToast({ row, org, drawerOpen, dismiss, markRead }: {
  row: DrawerNotification
  org: string | null
  drawerOpen: boolean
  dismiss: () => void
  markRead: () => void
}) {
  const remaining = useRef(6000)
  const started = useRef(0)
  const timer = useRef<number>()
  const handler = useRef(dismiss)
  handler.current = dismiss
  const pause = () => {
    if (timer.current === undefined) return
    window.clearTimeout(timer.current)
    timer.current = undefined
    remaining.current -= Date.now() - started.current
  }
  const resume = () => {
    if (timer.current !== undefined) return
    started.current = Date.now()
    timer.current = window.setTimeout(() => handler.current(), Math.max(0, remaining.current))
  }
  useEffect(() => {
    resume()
    return () => window.clearTimeout(timer.current)
  }, [])
  const type = row.event_type.startsWith('brief.') ? 'brief'
    : row.event_type.startsWith('proposal.') ? 'proposal'
    : row.kind === 'assignments' ? 'project'
    : row.kind === 'approvals' && row.event_type.startsWith('approval.') ? 'approval' : 'review'
  return createPortal(
    <aside className="notification-toast" role="status" onMouseEnter={pause} onMouseLeave={(event) => { if (!event.currentTarget.matches(':focus-within')) resume() }} onFocus={pause} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) resume()
    }}>
      <NotificationAvatar row={row} />
      <div>
        <p><NotificationSentence row={row} /></p>
        <p className="notification-toast-meta">{row.project_name} · just now</p>
        <div className="notification-toast-actions">
          <Link to={notificationHref(row, org)} onClick={() => { markRead(); dismiss() }}>Open {type}</Link>
          <button type="button" onClick={dismiss}>Dismiss</button>
        </div>
      </div>
      <button type="button" className="notification-icon" aria-label="Close notification" onClick={dismiss}><X size={17} /></button>
    </aside>, (drawerOpen && document.getElementById('notifications-drawer')) || document.body,
  )
}
