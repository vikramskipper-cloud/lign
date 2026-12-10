import { useEffect, useRef, useState, type MouseEvent, type RefObject } from 'react'
import { Link, useNavigate } from 'react-router'
import * as Tabs from '@radix-ui/react-tabs'
import { Archive, CheckCircle2, Mail, MailOpen, Settings, X } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogTitle } from '@/ui/dialog'
import { FilterChips, FilterMenu } from '@/ui/FilterMenu'
import { relative } from '@/lib/formatDate'
import { AssetCardThumb } from '@/features/files/AssetCardThumb'
import { fetchDrawer, useDrawerActions, useDrawerFeed } from './drawerQueries'
import { needsAction, notificationGroup, notificationHref, notificationTypes, type DrawerNotification, type DrawerType } from './drawerModel'
import { NotificationAvatar, NotificationSentence } from './NotificationPresentation'

type Tab = 'all' | 'unread'
const groups = ['Today', 'Yesterday', 'This week', 'Earlier']

function NotificationThumbnail({ id }: { id: string }) {
  const element = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!element.current) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true)
        observer.disconnect()
      }
    })
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [])
  return <span ref={element} className="notification-thumb" aria-hidden="true">
    {visible && <AssetCardThumb currentVersionId={id} previewPdf />}
  </span>
}

export default function NotificationsDrawer({ org, unreadCount, archivedInitially, highlight, close, bell }: {
  org: string | null
  unreadCount?: number
  archivedInitially: boolean
  highlight?: string
  close: () => void
  bell: RefObject<HTMLButtonElement>
}) {
  const navigate = useNavigate()
  const [archived, setArchived] = useState(archivedInitially)
  const [tabChoice, setTab] = useState<Tab | undefined>(archivedInitially ? 'all' : undefined)
  const tab = tabChoice ?? (unreadCount ? 'unread' : 'all')
  const [project, setProject] = useState('')
  const [type, setType] = useState<DrawerType | ''>('')
  const [highlighted, setHighlighted] = useState<DrawerNotification>()
  const firstFocus = useRef<HTMLButtonElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLButtonElement>(null)
  const query = useDrawerFeed(org, { unread: tab === 'unread' && !archived, archived, project, type })
  const mutation = useDrawerActions(org)
  const unread = unreadCount ?? query.data?.pages[0]?.unread_count ?? 0
  const rows = query.data?.pages.flatMap((page) => page.rows) ?? []
  if (highlighted && archived === archivedInitially && !project && !type && !rows.some((row) => row.id === highlighted.id)) rows.push(highlighted)
  const distinct = [...new Map(rows.map((row) => [row.id, row])).values()].sort(
    (a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
  )
  useEffect(() => {
    if (tabChoice === undefined && (unreadCount !== undefined || query.data)) setTab(unread > 0 ? 'unread' : 'all')
  }, [tabChoice, unread, unreadCount, query.data])
  const filtered = Boolean(archived || project || type)
  const projectOptions = (query.data?.pages[0]?.projects ?? []).map(({ id, name }) => ({ value: id, label: name }))
  const typeOptions = notificationTypes.map(([value, label]) => ({ value, label }))
  const filterChips = [
    ...(project ? [{ label: 'Project: ' + (projectOptions.find(({ value }) => value === project)?.label ?? 'Selected project'), remove: () => setProject('') }] : []),
    ...(type ? [{ label: 'Type: ' + (typeOptions.find(({ value }) => value === type)?.label ?? 'Selected type'), remove: () => setType('') }] : []),
    ...(archived ? [{ label: 'Archived', remove: () => setArchived(false) }] : []),
  ]
  const clear = () => {
    setArchived(false)
    setProject('')
    setType('')
  }

  useEffect(() => {
    if (!highlight) return
    const controller = new AbortController()
    void fetchDrawer(org, { id: highlight, archived: archivedInitially, signal: controller.signal })
      .then((page) => {
        if (!controller.signal.aborted) setHighlighted(page.rows[0])
      }).catch(() => {})
    return () => controller.abort()
  }, [org, highlight, archivedInitially])

  useEffect(() => {
    if (!highlight) return
    document.getElementById('notification-' + (highlighted?.id ?? highlight))?.scrollIntoView({ block: 'nearest' })
  }, [highlight, highlighted, query.dataUpdatedAt])

  const { fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = query
  useEffect(() => {
    if (tab !== 'all' || !end.current || !hasNextPage || isFetchingNextPage || isFetchNextPageError) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void fetchNextPage()
    }, { root: scroll.current, rootMargin: '100px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [tab, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage])

  const changeRows = (action: 'read' | 'unread' | 'archive' | 'read_all', row?: DrawerNotification) => {
    mutation.mutate({ action, ids: row?.ids }, {
      onSuccess: () => setHighlighted(undefined),
      onError: () => toast.error('Could not update notifications. Try again.'),
    })
  }
  const open = (event: MouseEvent<HTMLAnchorElement>, row: DrawerNotification, href: string) => {
    if (row.unread) changeRows('read', row)
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return
    event.preventDefault()
    navigate(href)
  }

  const now = new Date()
  return (
    <Dialog open onOpenChange={(value) => { if (!value) close() }}>
      <DialogContent
        id="notifications-drawer"
        className="notifications-drawer lign-warm"
        overlayClassName="notifications-overlay"
        placement="drawer"
        hideClose
        dirty={false}
        initialFocusRef={firstFocus}
        onInteractOutside={(event) => {
          if (event.target instanceof Node && bell.current?.contains(event.target)) event.preventDefault()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          bell.current?.focus({ preventScroll: true })
        }}
      >
        <div className="notifications-title-row">
          <DialogTitle>Notifications</DialogTitle>
          {unread > 0 && <button className="notification-text-button" disabled={mutation.isPending} onClick={() => changeRows('read_all')}>Mark all read</button>}
          <Link className="notification-icon" to="/account/notifications" aria-label="Notification preferences" title="Notification preferences"><Settings size={18} aria-hidden="true" /></Link>
          <button className="notification-icon" type="button" ref={firstFocus} aria-label="Close notifications" onClick={close}><X size={19} /></button>
        </div>
        <Tabs.Root className="notifications-content" value={tab} onValueChange={(value) => {
          setTab(value === 'unread' ? 'unread' : 'all')
          if (value === 'unread') setArchived(false)
          scroll.current?.scrollTo(0, 0)
        }}>
          <div className="notifications-toolbar">
            <Tabs.List className="notifications-tabs" aria-label="Notification views">
              <Tabs.Trigger value="unread">Unread <span className="notification-count" data-has-count={unread > 0}>{unread}</span></Tabs.Trigger>
              <Tabs.Trigger value="all">All</Tabs.Trigger>
            </Tabs.List>
            <FilterMenu chips={filterChips} clear={clear} sections={[
              { label: 'Project', value: project, options: [{ value: '', label: 'All projects' }, ...projectOptions], searchAfter: 1, onChange: setProject },
              { label: 'Type', value: type, options: [{ value: '', label: 'All types' }, ...typeOptions], onChange: (value) => setType(value as DrawerType | '') },
              { label: 'Archive', value: archived ? ['archived'] : [], options: [{ value: 'archived', label: 'Show archived' }],
                onChange: () => {
                  setArchived(!archived)
                  if (!archived) setTab('all')
                } },
            ]} />
          </div>
          <FilterChips chips={filterChips} />
          <Tabs.Content key={tab} value={tab} ref={scroll} className="notification-scroll" aria-busy={query.isPending || undefined}>
            {query.isPending ? <p className="notification-status" role="status">Loading notifications…</p>
              : query.isError && !distinct.length ? <p className="notification-status" role="alert">Could not load notifications. <button className="notification-text-button" onClick={() => void query.refetch()}>Retry</button></p>
              : !distinct.length ? (
                <div className="notification-empty">
                  {!filtered && tab === 'unread' && <span className="notification-caught-up"><CheckCircle2 size={24} /></span>}
                  <h3>{filtered ? 'Nothing matches these filters' : tab === 'unread' ? "You're all caught up" : 'Nothing yet.'}</h3>
                  {!filtered && <p>{tab === 'unread' ? 'Mentions, reviews and approvals that involve you will show up here.' : "You'll see mentions, reviews and approvals here."}</p>}
                  {filtered ? <button className="notification-text-button" onClick={clear}>Clear filters</button>
                    : tab === 'unread' && <button className="notification-pill" onClick={() => setTab('all')}>See all notifications</button>}
                </div>
              ) : (
                <>
                  {groups.map((group) => {
                    const items = distinct.filter((row) => notificationGroup(row.created_at, now) === group)
                    if (!items.length) return null
                    return (
                      <section key={group} aria-label={group}>
                        <h3 className="notification-group">{group}</h3>
                        <ul className="notification-list">
                          {items.map((row) => {
                            const href = notificationHref(row, org)
                            return (
                              <li key={row.id} className="notification-row" id={'notification-' + row.id} data-unread={row.unread}>
                                <Link className="notification-row-link" to={href} onClick={(event) => open(event, row, href)}>
                                  <span className="notification-dot" aria-hidden="true" />
                                  <NotificationAvatar row={row} />
                                  <div className="notification-copy">
                                    <p className="notification-sentence"><NotificationSentence row={row} /></p>
                                    {row.kind === 'mentions' && row.excerpt && <blockquote>“{row.excerpt}”</blockquote>}
                                    <p className="notification-meta">
                                      <span>{row.project_name} · {relative(row.created_at)}</span>
                                      {row.ids.length > 1 && <span className="notification-updates">· {row.ids.length} updates</span>}
                                      {needsAction(row) && <span className="notification-needs-you">Needs you</span>}
                                    </p>
                                  </div>
                                  {row.version_id && <NotificationThumbnail id={row.version_id} />}
                                </Link>
                                <div className="notification-row-actions">
                                  <button className="notification-icon" aria-label={row.unread ? 'Mark as read' : 'Mark as unread'}
                                    title={row.unread ? 'Mark as read' : 'Mark as unread'} disabled={mutation.isPending}
                                    onClick={() => changeRows(row.unread ? 'read' : 'unread', row)}>
                                    {row.unread ? <MailOpen size={16} /> : <Mail size={16} />}
                                  </button>
                                  {!archived && <button className="notification-icon" aria-label="Archive" title="Archive" disabled={mutation.isPending} onClick={() => changeRows('archive', row)}><Archive size={16} /></button>}
                                </div>
                              </li>
                            )
                          })}
                        </ul>
                      </section>
                    )
                  })}
                  {query.hasNextPage ? (
                    <button ref={end} className="notification-text-button notification-more" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
                      {query.isFetchingNextPage ? 'Loading…' : query.isFetchNextPageError ? 'Retry loading more' : 'Load more notifications'}
                    </button>
                  ) : tab === 'unread' && <button className="notification-text-button notification-more" onClick={() => setTab('all')}>See earlier notifications</button>}
                </>
              )}
          </Tabs.Content>
        </Tabs.Root>
      </DialogContent>
    </Dialog>
  )
}
