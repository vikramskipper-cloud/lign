import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Bell } from 'lucide-react'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { useNavigationContext } from '@/shell/navigationContext'
import { notificationsProfileChannel } from '@/features/realtime/channels'
import { fetchDrawer, useDrawerActions, useDrawerBadge } from './drawerQueries'
import { needsAction, type DrawerNotification } from './drawerModel'
import { rememberDrawerPage } from './InboxScreen'
import './notifications-drawer.css'

const Drawer = lazy(() => import('./NotificationsDrawer'))
const NotificationToast = lazy(() => import('./NotificationToast'))

export function NotificationBell() {
  const { organizationId, isLoading, isMember } = useNavigationContext()
  const org = isMember ? organizationId ?? null : null
  const { user } = useSession()
  const cache = useQueryClient()
  const [params, setParams] = useSearchParams()
  const { pathname, search, hash } = useLocation()
  const bell = useRef<HTMLButtonElement>(null)
  const [toasts, setToasts] = useState<DrawerNotification[]>([])
  const seen = useRef(new Set<string>())
  const query = useDrawerBadge(org, !isLoading)
  const actions = useDrawerActions(org)
  const isOpen = params.get('notifications') === 'open'
  const unread = query.data ?? 0

  const setOpen = useCallback((open: boolean) => {
    setParams((current) => {
      const next = new URLSearchParams(current)
      if (open) next.set('notifications', 'open')
      else for (const key of ['notifications', 'notificationArchive', 'notificationHighlight']) next.delete(key)
      return next
    }, { replace: true, preventScrollReset: true })
  }, [setParams])

  useEffect(() => {
    if (!isLoading) rememberDrawerPage(pathname, search, hash, organizationId)
  }, [pathname, search, hash, organizationId, isLoading])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'n' || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      const target = event.target
      if (target instanceof HTMLElement && (target.closest('input,textarea,select,[contenteditable],[role=dialog]'))) return
      event.preventDefault()
      setOpen(!isOpen)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [isOpen, setOpen])

  useEffect(() => {
    if (!user?.id || isLoading) return
    let disposed = false
    let connected = false
    setToasts([])
    const filter = `recipient_profile_id=eq.${user.id}`
    const invalidate = () => { if (!disposed) void cache.invalidateQueries({ queryKey: ['notification'] }) }
    const channel = supabase.channel(notificationsProfileChannel(user.id))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter }, (event) => {
        invalidate()
        const row = event.new as DrawerNotification
        // Only candidate assignments need an additional lookup for the toast.
        if (!row.id || seen.current.has(row.id) || (row.category !== 'assigned_to_me' &&
          row.event_type !== 'project.participant.added' && row.event_type !== 'project.participant.role_changed')) return
        seen.current.add(row.id)
        if (seen.current.size > 500) seen.current.delete(seen.current.values().next().value!)
        void fetchDrawer(org, { id: row.id, limit: 1 }).then((page) => {
          const notice = page.rows[0]
          if (!disposed && notice?.unread && needsAction(notice)) setToasts((queue) => [...queue, notice])
        }).catch(() => {})
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'notifications', filter }, invalidate)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          if (connected) invalidate()
          connected = true
        }
      })
    return () => {
      disposed = true
      void supabase.removeChannel(channel)
    }
  }, [user?.id, org, isLoading, cache])

  return (
    <>
      <button
        ref={bell}
        type="button"
        className="notification-bell"
        aria-label={`Notifications, ${unread} unread`}
        aria-haspopup="dialog"
        aria-controls={isOpen ? 'notifications-drawer' : undefined}
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
      >
        <Bell size={19} aria-hidden="true" />
        {unread > 0 && <span className="notification-badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
      </button>
      <Suspense fallback={null}>
        {isOpen && !isLoading && (
          <Drawer
            key={org ?? 'shared'}
            org={org}
            unreadCount={query.data}
            archivedInitially={params.get('notificationArchive') === '1'}
            highlight={params.get('notificationHighlight') ?? undefined}
            close={() => setOpen(false)}
            bell={bell}
          />
        )}
        {toasts[0] && (
          <NotificationToast
            key={toasts[0].id}
            row={toasts[0]}
            org={org}
            drawerOpen={isOpen}
            dismiss={() => setToasts((queue) => queue.slice(1))}
            markRead={() => actions.mutate({ action: 'read', ids: toasts[0].ids })}
          />
        )}
      </Suspense>
    </>
  )
}
