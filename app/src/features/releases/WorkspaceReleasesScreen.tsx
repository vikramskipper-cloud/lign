import { useParams } from 'react-router'
import { LoadingPage } from '@/ui/loading-page'
import { ReleasesDashboardBody } from './ReleasesDashboardBody'

export const WorkspaceReleasesHandle = { crumb: 'Packages' }

export function WorkspaceReleasesScreen() {
  const { ws_id } = useParams<{ ws_id: string }>()
  if (!ws_id) return <LoadingPage />
  return (
    <ReleasesDashboardBody
      workspaceId={ws_id}
      projectId={null}
      heading="Packages"
      subheading={
        <p className="text-sm text-[var(--color-text-muted)]">
          Delivery packages across this workspace.
        </p>
      }
    />
  )
}
