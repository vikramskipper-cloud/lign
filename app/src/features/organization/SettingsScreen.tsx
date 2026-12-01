import { lazy, Suspense, useRef } from 'react'
import {
  Link,
  Navigate,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router'
import { useNavigationContext } from '@/shell/navigationContext'
import './navigation.css'
const WorkspacesSettings = lazy(() => import('./WorkspacesSettings'))
const OrganizationSettings = lazy(() =>
  import('./OrganizationSettings').then((m) => ({ default: m.Component })),
)
const MembersSettings = lazy(() =>
  import('@/features/workspaces/OrgPeopleScreen').then((m) => ({
    default: m.OrgPeopleScreen,
  })),
)
export function Component() {
  const context = useNavigationContext(),
    { settings_tab: tab = 'organisation' } = useParams(),
    [params] = useSearchParams(),
    navigate = useNavigate(),
    refs = useRef<(HTMLAnchorElement | null)[]>([])
  if (context.isLoading)
    return (
      <p role="status" className="management-page">
        Loading settings…
      </p>
    )
  if (context.isError || !context.organizationId)
    return (
      <p className="management-page" role="alert">
        Organisation settings unavailable.
      </p>
    )
  const org = context.organizationId,
    tabs = [
      { id: 'organisation', label: 'Organisation' },
      ...(context.isAdmin ? [{ id: 'workspaces', label: 'Workspaces' }] : []),
      { id: 'members', label: 'Members & access' },
      { id: 'billing', label: 'Billing' },
    ]
  if (!['organisation', 'workspaces', 'members', 'billing'].includes(tab))
    return <Navigate replace to={`/settings/organisation?org=${org}`} />
  if (tab === 'workspaces' && !context.isAdmin)
    return (
      <div className="management-page">
        <h1>Settings</h1>
        <p role="alert">
          Only organisation owners and administrators can manage workspaces.
        </p>
        <Link
          className="management-text-button"
          to={`/settings/organisation?org=${org}`}
        >
          Organisation settings
        </Link>
      </div>
    )
  const to = (id: string) => {
    const next = new URLSearchParams(params)
    next.set('org', org)
    next.delete('workspace')
    next.delete('focus')
    return `/settings/${id}?${next}`
  }
  return (
    <div className="management-page">
      <header className="management-heading">
        <div>
          <h1>Settings</h1>
          <p>{context.organizationName}</p>
        </div>
      </header>
      <nav className="settings-tabs" role="tablist" aria-label="Settings">
        {tabs.map((t, i) => (
          <Link
            key={t.id}
            ref={(el) => {
              refs.current[i] = el
            }}
            id={'settings-tab-' + t.id}
            role="tab"
            aria-selected={tab === t.id}
            aria-controls="settings-content"
            tabIndex={tab === t.id ? 0 : -1}
            to={to(t.id)}
            onKeyDown={(e) => {
              const index =
                e.key === 'ArrowRight'
                  ? (i + 1) % tabs.length
                  : e.key === 'ArrowLeft'
                    ? (i + tabs.length - 1) % tabs.length
                    : e.key === 'Home'
                      ? 0
                      : e.key === 'End'
                        ? tabs.length - 1
                        : -1
              if (index < 0) return
              e.preventDefault()
              navigate(to(tabs[index].id))
              refs.current[index]?.focus()
            }}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <section
        id="settings-content"
        role="tabpanel"
        aria-labelledby={'settings-tab-' + tab}
        tabIndex={0}
        className="settings-content"
      >
        <Suspense fallback={<p role="status">Loading settings…</p>}>
          {tab === 'workspaces' ? (
            <WorkspacesSettings key={org} orgId={org} />
          ) : tab === 'organisation' ? (
            <OrganizationSettings organizationId={org} embedded />
          ) : tab === 'members' ? (
            <MembersSettings organizationId={org} embedded />
          ) : (
            <div className="management-card management-empty">
              <h2>Billing</h2>
              <p>Billing management is not available during the beta.</p>
            </div>
          )}
        </Suspense>
      </section>
    </div>
  )
}
