import { lazy, Suspense } from 'react'
import {
  Link,
  Navigate,
  useParams,
} from 'react-router'
import { useNavigationContext } from '@/shell/navigationContext'
import { SettingsCard } from './SettingsCard'
import './navigation.css'
const WorkspacesSettings = lazy(() => import('./WorkspacesSettings'))
const GeneralSettings = lazy(() => import('./GeneralSettings'))
const ApprovalSettings = lazy(() => import('./ApprovalSettings'))
const OrganizationSettings = lazy(() =>
  import('./OrganizationSettings').then((m) => ({ default: m.Component })),
)
const pages = {
  organisation: ['General', 'Manage your studio profile and regional defaults.'],
  workspaces: ['Workspaces', 'Group projects by team or client and manage who leads each workspace.'],
  billing: ['Billing', 'Manage your organisation’s billing.'],
  disciplines: ['Disciplines & briefs', 'Choose project disciplines and set up starting brief questions.'],
  approvals: ['Approvals & reviews', 'Set studio-wide defaults for sharing and approvals.'],
} as const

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
  if (!Object.hasOwn(pages, tab))
    return <Navigate replace to={`/settings/organisation?org=${org}`} />
  const [title, description] = pages[tab as keyof typeof pages]
  const forbidden = tab === 'workspaces' && !context.isAdmin || tab === 'billing' && !context.isOwner
  return (
    <div className="management-page studio-settings-page">
      <header className="studio-settings-heading">
        <h1>{title}</h1>
        <p>{description}</p>
      </header>
      <section className="settings-content">
        <Suspense fallback={<p role="status">Loading settings…</p>}>
          {forbidden ? <SettingsCard title="Access restricted" description="These settings require a different studio role.">
            <p role="alert">{tab === 'billing' ? 'Only organisation owners can access Billing.' : 'Only organisation owners and administrators can manage workspaces.'}</p>
            <Link className="management-text-button" to={`/settings/organisation?org=${org}`}>General settings</Link>
          </SettingsCard> : tab === 'workspaces' ? (
            <WorkspacesSettings key={org} orgId={org} />
          ) : tab === 'disciplines' ? (
            <OrganizationSettings organizationId={org} />
          ) : tab === 'approvals' ? (
            <ApprovalSettings org={org} />
          ) : tab === 'organisation' ? (
            <GeneralSettings org={org} />
          ) : (
            <SettingsCard title="Billing details" description="Billing management is not available during the beta."><></></SettingsCard>
          )}
        </Suspense>
      </section>
    </div>
  )
}
