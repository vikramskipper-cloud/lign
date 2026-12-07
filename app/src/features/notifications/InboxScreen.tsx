import { Navigate, useLocation, useParams } from 'react-router'
export const InboxHandle = { crumb: 'Notifications' }
export function InboxScreen() {
  const { ws_id } = useParams(),
    location = useLocation(),
    params = new URLSearchParams(location.search)
  if (ws_id) params.set('workspace', ws_id)
  return (
    <Navigate
      replace
      to={{
        pathname: '/notifications',
        search: params.toString(),
        hash: location.hash,
      }}
    />
  )
}
