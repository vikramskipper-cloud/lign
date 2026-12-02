import { useParams } from 'react-router'
import { useProject } from './queries'
/** Resolve the workspace behind canonical project URLs using the existing RLS read. */
export function useRouteWorkspaceId() {
  const { ws_id, proj_id } = useParams()
  const project = useProject(ws_id ? undefined : proj_id)
  return ws_id ?? project.data?.workspace_id
}
