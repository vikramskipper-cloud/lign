import { lazy, Suspense, useState } from 'react'
import { Plus } from 'lucide-react'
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
const DiscoveryPresetSettings = lazy(() => import('@/features/crm/DiscoveryPresetSettings'))
const ModuleSettings = lazy(() => import('@/features/crm/ModuleSettings'))
const ApprovalSettings = lazy(() => import('./ApprovalSettings'))
const OrganizationSettings = lazy(() =>
  import('./OrganizationSettings').then((m) => ({ default: m.Component })),
)
const pages = {
  organisation: ['General', 'Manage your studio profile and regional defaults.'],
  workspaces: ['Workspaces', 'Group projects by team or client, each with its own lead.'],
  billing: ['Billing', 'Manage your organisation’s billing.'],
  disciplines: ['Disciplines & briefs', ''],
  'discovery-quotes': ['Discovery quotes', 'Set up reusable services and fixed-price quote templates for your studio.'],
  modules: ['Modules', 'Turn optional parts of LIGN on or off for your studio.'],
  approvals: ['Approvals & reviews', 'Set studio-wide defaults for sharing and approvals.'],
} as const

export function Component() {
  const [creatingWorkspaceIn, setCreatingWorkspaceIn] = useState<string>()
  const context = useNavigationContext(),
    { settings_tab, disciplineId } = useParams(),
    tab = disciplineId ? 'disciplines' : settings_tab ?? 'organisation'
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
  if (tab === 'disciplines') {
    return <div className="management-page studio-settings-page">
      <Suspense fallback={<p role="status">Loading disciplines…</p>}>
        <OrganizationSettings organizationId={org} disciplineId={disciplineId} />
      </Suspense>
    </div>
  }
  const [title, description] = pages[tab as keyof typeof pages]
  const forbidden = (tab === 'workspaces' || tab === 'modules' || tab === 'discovery-quotes') && !context.isAdmin || tab === 'billing' && !context.isOwner
  return (
    <div className="management-page studio-settings-page">
      <header className="studio-settings-heading">
        {tab === 'workspaces' && !forbidden ? (
          <div className="workspace-settings-heading-row">
            <h1>{title}</h1>
            <button type="button" className="management-button workspace-settings-new" onClick={() => setCreatingWorkspaceIn(org)}>
              <Plus size={16} aria-hidden="true" />
              New workspace
            </button>
          </div>
        ) : <h1>{title}</h1>}
        <p>{description}</p>
      </header>
      <section className="settings-content">
        <Suspense fallback={<p role="status">Loading settings…</p>}>
          {forbidden ? <SettingsCard title="Access restricted" description="These settings require a different studio role.">
            <p role="alert">{tab === 'billing' ? 'Only organisation owners can access Billing.' : 'This setting is available to organisation owners and admins.'}</p>
            <Link className="management-text-button" to={`/settings/organisation?org=${org}`}>General settings</Link>
          </SettingsCard> : tab === 'discovery-quotes' ? (
            <DiscoveryPresetSettings key={org} org={org} />
          ) : tab === 'workspaces' ? (
            <WorkspacesSettings
              key={org}
              orgId={org}
              creating={creatingWorkspaceIn === org}
              onCreatingChange={(open) => setCreatingWorkspaceIn(open ? org : undefined)}
            />
          ) : tab === 'modules' ? (
            <ModuleSettings key={org} org={org} />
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
