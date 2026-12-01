import { Navigate, useLocation, useParams } from 'react-router'
export const InboxHandle = { crumb: 'Inbox' }
export function InboxScreen() {
  const { ws_id } = useParams(),
    location = useLocation(),
    params = new URLSearchParams(location.search)
  if (ws_id) params.set('workspace', ws_id)
  return (
    <Navigate
      replace
      to={{
        pathname: '/inbox',
        search: params.toString(),
        hash: location.hash,
      }}
    />
  )
}
