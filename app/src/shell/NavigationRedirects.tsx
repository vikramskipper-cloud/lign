import { Navigate, useLocation, useParams } from 'react-router'
export function LegacyWorkspaceRedirect() {
  const { id, ws_id } = useParams(),
    location = useLocation(),
    params = new URLSearchParams(location.search)
  if (id || ws_id) params.set('workspace', id ?? ws_id!)
  return (
    <Navigate
      replace
      to={{
        pathname: id || ws_id ? '/projects' : '/settings/workspaces',
        search: params.toString(),
        hash: location.hash,
      }}
    />
  )
}
export function LegacySettingsRedirect() {
  const { org_id } = useParams(),
    location = useLocation(),
    params = new URLSearchParams(location.search)
  if (org_id) params.set('org', org_id)
  return (
    <Navigate
      replace
      to={{
        pathname: '/settings/organisation',
        search: params.toString(),
        hash: location.hash,
      }}
    />
  )
}
