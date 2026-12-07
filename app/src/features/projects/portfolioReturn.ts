const key = (orgId: string) => 'lign.projectsReturn.' + orgId

function validProjectsPath(path: unknown, orgId: string): path is string {
  if (typeof path !== 'string' || !path.startsWith('/projects?')) return false
  const params = new URLSearchParams(path.slice('/projects?'.length))
  return params.get('org') === orgId
}

export function rememberProjectsPath(orgId: string, path: string) {
  if (validProjectsPath(path, orgId)) {
    try {
      sessionStorage.setItem(key(orgId), path)
    } catch {
      // Navigation still works if storage is unavailable.
    }
  }
}

export function savedProjectsPath(
  orgId: string | undefined,
  incoming?: string | null,
) {
  if (!orgId) return '/projects'
  if (validProjectsPath(incoming, orgId)) return incoming
  try {
    const saved = sessionStorage.getItem(key(orgId))
    if (validProjectsPath(saved, orgId)) return saved
  } catch {
    // Use the organisation's project index when storage is unavailable.
  }
  return '/projects?' + new URLSearchParams({ org: orgId })
}

export function withProjectsReturn(to: string, projectsPath: string) {
  const url = new URL(to, 'https://local.invalid')
  url.searchParams.set('projectsFrom', projectsPath)
  return url.pathname + url.search + url.hash
}
