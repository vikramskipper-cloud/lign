import { Navigate, useParams } from 'react-router'
export const ProjectRequirementsHandle = { crumb: 'Requirements' }
export function ProjectRequirementsScreen() {
  const { ws_id, proj_id } = useParams()
  return <Navigate replace to={`/workspace/${ws_id}/project/${proj_id}/brief?step=requirements`} />
}
