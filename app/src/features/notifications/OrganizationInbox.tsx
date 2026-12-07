import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Filter, Inbox as InboxIcon } from 'lucide-react'
import { useNavigationContext } from '@/shell/navigationContext'
import { supabase } from '@/lib/supabase'
import { humanizeError } from '@/features/shared/errors'
import { useOrganizationBadge } from './organizationQueries'
import { InboxUpdateRow, type UpdateAction } from './InboxUpdateRow'
import { useInboxProjects, useMentionCount, useUpdateFeed } from './inboxFeed'
import {
  activeUpdateFilters,
  dateOptions,
  inboxTabs,
  readUpdateFilters,
  updateDateRange,
  updateFilterKeys,
  updateGroup,
  updateTypes,
  type UpdateTab,
  type UpdateFilters,
} from './inboxModel'
import './inbox.css'
const emptyTitles = {
  all: 'No notifications yet',
  unread: 'No unread updates',
  mentions: 'No mentions yet',
}
export function Component() {
  const scope = useNavigationContext(),
    [params, setParams] = useSearchParams(),
    qc = useQueryClient(),
    [filterOpen, setFilterOpen] = useState(false),
    [now, setNow] = useState(() => new Date()),
    tabs = useRef<(HTMLButtonElement | null)[]>([]),
    filterToggle = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const org = scope.organizationId,
    filters = readUpdateFilters(params),
    archived =
      params.get('view') === 'archived' || params.get('tab') === 'archived',
    rawTab = params.get('tab'),
    tab: UpdateTab = inboxTabs.some((t) => t.id === rawTab)
      ? (rawTab as UpdateTab)
      : 'all',
    count = activeUpdateFilters(filters),
    options = scope.workspaces.filter(
      (w) => w.organization_id === org && w.status === 'active',
    ),
    invalidWorkspace = Boolean(
      filters.workspace &&
      !scope.isLoading &&
      !options.some((w) => w.id === filters.workspace),
    ),
    range = updateDateRange(filters, now),
    badge = useOrganizationBadge(org),
    mentions = useMentionCount(
      org,
      filters.workspace || undefined,
      !invalidWorkspace && !scope.isLoading,
    ),
    projects = useInboxProjects(org)
  const query = useUpdateFeed(
    org,
    filters.workspace || undefined,
    archived ? 'archived' : tab,
    range.filters,
    filters,
    !scope.isLoading && !scope.isError && !invalidWorkspace && !range.error,
  )
  const rows = invalidWorkspace
      ? []
      : Array.from(
          new Map(
            query.data?.pages.flatMap((p) => p.rows).map((n) => [n.id, n]) ??
              [],
          ).values(),
        ),
    projectNames = new Map(projects.data?.map((p) => [p.id, p.name]) ?? []),
    highlight = params.get('highlight')
  useEffect(() => {
    if (!highlight || !rows.some((n) => n.id === highlight)) return
    const frame = window.requestAnimationFrame(() =>
      document
        .getElementById('notification-' + highlight)
        ?.scrollIntoView({ block: 'nearest' }),
    )
    return () => window.cancelAnimationFrame(frame)
  }, [highlight, query.dataUpdatedAt])
  const mutation = useMutation({
    mutationFn: async ({
      action,
      id,
    }: {
      action: UpdateAction
      id?: string
    }) => {
      const rpc =
          action === 'all'
            ? 'mark_organization_notifications_read'
            : action === 'read'
              ? 'mark_notification_read'
              : action === 'unread'
                ? 'mark_notification_unread'
                : 'archive_notification',
        args =
          action === 'all'
            ? {
                p_organization_id: org,
                p_workspace_id: filters.workspace || null,
              }
            : { p_notification_id: id }
      const { error } = await supabase.rpc(rpc, args)
      if (error) throw error
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['notification'] })
    },
  })
  const run = async (action: UpdateAction, id?: string) => {
    if (mutation.isPending) return false
    try {
      await mutation.mutateAsync({ action, id })
      return true
    } catch {
      return false
    }
  }
  const change = (key: keyof UpdateFilters, value: string | boolean) =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old)
        next.delete('ws')
        for (const k of [
          'category',
          'priority',
          'source',
          'dateFrom',
          'dateTo',
          'date_from',
          'date_to',
        ])
          next.delete(k)
        if (org) next.set('org', org)
        if (key !== 'workspace' && filters.workspace)
          next.set('workspace', filters.workspace)
        if (key === 'high') value ? next.set('high', '1') : next.delete('high')
        else if (value && !(key === 'date' && value === 'any'))
          next.set(key, String(value))
        else next.delete(key)
        if (key === 'date' && value !== 'custom') {
          next.delete('from')
          next.delete('to')
        }
        if (
          key === 'workspace' &&
          value &&
          projects.data?.find((p) => p.id === filters.project)?.workspace_id !==
            value
        )
          next.delete('project')
        return next
      },
      { replace: true },
    )
  const clear = () =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old)
        updateFilterKeys.forEach((k) => next.delete(k))
        return next
      },
      { replace: true },
    )
  const viewLink = (archive: boolean) => {
    const next = new URLSearchParams(params)
    next.delete('tab')
    archive ? next.set('view', 'archived') : next.delete('view')
    if (org) next.set('org', org)
    return `/notifications?${next}`
  }
  const clearHref = (() => {
    const next = new URLSearchParams(params)
    updateFilterKeys.forEach((k) => next.delete(k))
    if (org) next.set('org', org)
    return `/notifications?${next}`
  })()
  const setTab = (next: UpdateTab) =>
    setParams(
      (old) => {
        const p = new URLSearchParams(old)
        p.set('tab', next)
        return p
      },
      { replace: true },
    )
  const unread = query.data?.pages[0]?.facets.unread_count ?? badge.data
  const groups = ['Today', 'This week', 'Earlier']
    .map((title) => ({
      title,
      rows: rows.filter((n) => updateGroup(n.created_at, now) === title),
    }))
    .filter((g) => g.rows.length)
  const loading = scope.isLoading || query.isLoading,
    error = scope.isError || query.isError,
    empty = !loading && !error && !range.error && !rows.length
  return (
    <div className="inbox-page">
      <header className="inbox-heading">
        <div>
          <h1>Notifications</h1>
          <p>
            Updates from your projects. Decisions waiting on you live on
            Overview.
          </p>
        </div>
        <div className="inbox-header-actions">
          {!archived && (unread ?? 0) > 0 && (
            <button
              className="inbox-text-button"
              disabled={mutation.isPending||scope.isLoading||scope.isError||invalidWorkspace||Boolean(range.error)}
              title={filters.workspace?'Mark all updates in this workspace as read':'Mark all updates in this organisation as read'}
              onClick={() => void run('all')}
            >
              Mark all read
            </button>
          )}
          <Link className="inbox-archive-link" to={viewLink(!archived)}>
            {archived ? 'Back to notifications' : 'Archived'}
          </Link>
        </div>
      </header>
      <div className="inbox-toolbar">
        {archived ? (
          <h2 className="inbox-archive-heading">Archived updates</h2>
        ) : (
          <div className="inbox-tabs" role="tablist" aria-label="Notification views">
            {inboxTabs.map((t, i) => (
              <button
                key={t.id}
                ref={(el) => {
                  tabs.current[i] = el
                }}
                role="tab"
                id={'inbox-tab-' + t.id}
                aria-selected={tab === t.id}
                aria-controls="inbox-updates"
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => setTab(t.id)}
                onKeyDown={(e) => {
                  const index =
                    e.key === 'ArrowRight'
                      ? (i + 1) % 3
                      : e.key === 'ArrowLeft'
                        ? (i + 2) % 3
                        : e.key === 'Home'
                          ? 0
                          : e.key === 'End'
                            ? 2
                            : -1
                  if (index < 0) return
                  e.preventDefault()
                  setTab(inboxTabs[index].id)
                  tabs.current[index]?.focus()
                }}
              >
                {t.label}
                {t.id === 'unread' && unread !== undefined && (
                  <span>{unread}</span>
                )}
                {t.id === 'mentions' && mentions.isSuccess && (
                  <span>{mentions.data}</span>
                )}
              </button>
            ))}
          </div>
        )}
        <button
          ref={filterToggle}
          className={'inbox-filter-toggle' + (count ? ' has-filters' : '')}
          aria-expanded={filterOpen}
          aria-controls="inbox-filters"
          onClick={() => setFilterOpen((v) => !v)}
        >
          <Filter size={16} aria-hidden="true" />
          Filter{count > 0 ? ` · ${count}` : ''}
        </button>
      </div>
      {filterOpen && (
        <section
          className="inbox-filters"
          id="inbox-filters"
          aria-label="Filter updates"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setFilterOpen(false)
              filterToggle.current?.focus()
            }
          }}
        >
          <label>
            Project
            <select
              aria-label="Project"
              value={filters.project}
              disabled={projects.isLoading || projects.isError}
              onChange={(e) => change('project', e.target.value)}
            >
              <option value="">All projects</option>
              {projects.data
                ?.filter(
                  (p) =>
                    !filters.workspace || p.workspace_id === filters.workspace,
                )
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.archived_at ? ' (archived)' : ''}
                  </option>
                ))}
              {filters.project &&
                !projects.data?.some((p) => p.id === filters.project) && (
                  <option value={filters.project}>Unavailable project</option>
                )}
            </select>
          </label>
          <label>
            Type
            <select
              aria-label="Type"
              value={filters.type}
              onChange={(e) => change('type', e.target.value)}
            >
              <option value="">All types</option>
              {updateTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Date
            <select
              aria-label="Date"
              value={filters.date}
              onChange={(e) => change('date', e.target.value)}
            >
              {dateOptions.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          {filters.date === 'custom' && (
            <>
              <label>
                From
                <input
                  type="date"
                  aria-label="From"
                  value={filters.from}
                  max={filters.to || undefined}
                  onChange={(e) => change('from', e.target.value)}
                />
              </label>
              <label>
                To
                <input
                  type="date"
                  aria-label="To"
                  value={filters.to}
                  min={filters.from || undefined}
                  onChange={(e) => change('to', e.target.value)}
                />
              </label>
            </>
          )}
          {options.length > 1 && (
            <label>
              Workspace
              <select
                aria-label="Workspace"
                value={filters.workspace}
                onChange={(e) => change('workspace', e.target.value)}
              >
                <option value="">All workspaces</option>
                {options.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
                {invalidWorkspace && (
                  <option value={filters.workspace}>
                    Unavailable workspace
                  </option>
                )}
              </select>
            </label>
          )}
          <label className="inbox-high-control">
            <input
              type="checkbox"
              checked={filters.high}
              onChange={(e) => change('high', e.target.checked)}
            />
            High priority only
          </label>
          <button className="inbox-text-button" onClick={clear}>
            Clear
          </button>
          {projects.isError && (
            <p role="alert">
              Could not load project choices.{' '}
              <button
                className="inbox-text-button"
                onClick={() => void projects.refetch()}
              >
                Retry
              </button>
            </p>
          )}
        </section>
      )}
      {mutation.isError && (
        <p role="alert" className="inbox-error">
          Could not update this notification. {humanizeError(mutation.error)}
        </p>
      )}
      {range.error && (
        <p role="alert" className="inbox-error">
          {range.error}{' '}
          <button
            className="inbox-text-button"
            onClick={() => setFilterOpen(true)}
          >
            Edit filters
          </button>
        </p>
      )}
      {(badge.isError || mentions.isError) && (
        <p className="inbox-error" role="alert">
          Some update counts are unavailable.{' '}
          <button
            className="inbox-text-button"
            onClick={() => {
              void badge.refetch()
              void mentions.refetch()
            }}
          >
            Retry counts
          </button>
        </p>
      )}
      <section
        className="inbox-feed-card"
        id="inbox-updates"
        role={archived ? 'region' : 'tabpanel'}
        aria-labelledby={archived ? undefined : 'inbox-tab-' + tab}
        aria-label={archived ? 'Archived updates' : undefined}
        tabIndex={0}
        aria-busy={query.isFetching}
      >
        {loading && (
          <p className="inbox-loading" role="status">
            Loading updates…
          </p>
        )}
        {error && (
          <div className="inbox-empty">
            <p role="alert">Could not load updates.</p>
            <button
              className="inbox-text-button"
              onClick={() => {
                void scope.refresh()
                void query.refetch()
              }}
            >
              Retry
            </button>
          </div>
        )}
        {empty && (
          <div className="inbox-empty">
            <InboxIcon size={28} aria-hidden="true" />
            <h2>
              {count
                ? 'Nothing matches these filters'
                : archived
                  ? 'No archived updates'
                  : emptyTitles[tab]}
            </h2>
            <p>
              Approvals, comments and changes on your projects will show up
              here.
            </p>
            {count > 0 && (
              <Link className="inbox-text-button" to={clearHref} onClick={()=>setFilterOpen(false)}>
                Clear filters
              </Link>
            )}
          </div>
        )}
        {!loading &&
          !error &&
          !range.error &&
          groups.map((group) => (
            <section
              key={group.title}
              className="inbox-date-group"
              aria-label={group.title}
            >
              <h2>{group.title}</h2>
              <ul>
                {group.rows.map((n) => (
                  <InboxUpdateRow
                    key={n.id}
                    notification={n}
                    orgId={org ?? ''}
                    projectName={
                      n.project_id
                        ? (projectNames.get(n.project_id) ?? 'Project update')
                        : (options.find((w) => w.id === n.workspace_id)?.name ??
                          'Studio updates')
                    }
                    busy={mutation.isPending}
                    highlight={highlight === n.id}
                    onAction={run}
                  />
                ))}
              </ul>
            </section>
          ))}
        {query.isFetchNextPageError && (
          <p role="alert" className="inbox-loading">
            Could not load more updates. Try again.
          </p>
        )}
        {query.hasNextPage && (
          <button
            className="inbox-load-more"
            disabled={query.isFetchingNextPage || mutation.isPending}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? 'Loading…' : 'Load more updates'}
          </button>
        )}
      </section>
    </div>
  )
}
