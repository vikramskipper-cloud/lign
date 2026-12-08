import { lazy, Suspense } from 'react'
import {
  Link,
  Navigate,
  useParams,
} from 'react-router'
import { useNavigationContext } from '@/shell/navigationContext'
import './navigation.css'
const WorkspacesSettings = lazy(() => import('./WorkspacesSettings'))
const OrganizationSettings = lazy(() =>
  import('./OrganizationSettings').then((m) => ({ default: m.Component })),
)
export function Component() {
  const context = useNavigationContext(),
    { settings_tab: tab = 'organisation' } = useParams()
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
  const org = context.organizationId
  if (tab === 'members') return <Navigate replace to={`/people?org=${org}`} />
  if (!['organisation', 'workspaces', 'billing', 'disciplines'].includes(tab))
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
  return (
    <div className="management-page">
      <header className="management-heading">
        <div>
          <h1>Settings</h1>
          <p>{context.organizationName}</p>
        </div>
      </header>
      <section className="settings-content">
        <Suspense fallback={<p role="status">Loading settings…</p>}>
          {tab === 'workspaces' ? (
            <WorkspacesSettings key={org} orgId={org} />
          ) : tab === 'organisation' || tab === 'disciplines' ? (
            <OrganizationSettings organizationId={org} section={tab} />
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
