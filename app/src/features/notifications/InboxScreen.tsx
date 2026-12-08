import { Navigate, useLocation, useParams } from 'react-router'
import { useNavigationContext } from '@/shell/navigationContext'

export const InboxHandle = { crumb: 'Notifications' }
const lastPageKey = 'lign.notifications.previous-page'
const aliases = /^\/(?:org\/[^/]+\/|workspace\/[^/]+\/)?(?:notifications|inbox)\/?$/

export function rememberDrawerPage(pathname: string, search: string, hash: string, org?: string) {
  if (aliases.test(pathname)) return
  const params = new URLSearchParams(search)
  for (const key of ['notifications', 'notificationArchive', 'notificationHighlight']) params.delete(key)
  try {
    sessionStorage.setItem(lastPageKey, JSON.stringify({ pathname, search: params.toString(), hash, org }))
  } catch { /* Navigation does not require storage. */ }
}

export function InboxScreen() {
  const { ws_id, org_id } = useParams()
  const location = useLocation()
  const context = useNavigationContext()
  if (context.isLoading) return null
  const legacy = new URLSearchParams(location.search)
  const requestedOrg = org_id ?? legacy.get('org') ?? undefined
  const workspace = ws_id ?? legacy.get('workspace') ?? legacy.get('ws')
  const org = requestedOrg ?? context.organizationId
  let pathname = context.isMember ? '/overview' : '/shared-projects'
  let params = new URLSearchParams(org && context.isMember ? { org } : {})
  let hash = location.hash
  try {
    const previous = JSON.parse(sessionStorage.getItem(lastPageKey) ?? 'null')
    if (!workspace && previous?.org === org && typeof previous?.pathname === 'string'
      && /^\/(?![\\/])/.test(previous.pathname) && !aliases.test(previous.pathname)) {
      pathname = previous.pathname
      params = new URLSearchParams(previous.search)
      hash ||= previous.hash
    }
  } catch { /* Use the signed-in landing page for direct visits. */ }
  if (workspace && context.isMember) params.set('workspace', workspace)
  params.set('notifications', 'open')
  if (legacy.get('view') === 'archived' || legacy.get('tab') === 'archived') params.set('notificationArchive', '1')
  const highlight = legacy.get('highlight')
  if (highlight) params.set('notificationHighlight', highlight)
  return <Navigate replace to={{ pathname, search: params.toString(), hash }} />
}
