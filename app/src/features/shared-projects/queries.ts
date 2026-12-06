import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'

export interface SharedProject {
  project_id: string
  project_name: string
  workspace_id: string
  workspace_name: string
  organization_id: string | null
  organization_name: string
  project_role: string
  pending_review?: number
  pending_approval?: number
  issued_packages?: number
}

export const sharedProjectsKey = ['shared-projects'] as const

export async function listSharedProjects(includeActions = false) {
  const { data, error } = await supabase.rpc('list_my_shared_projects', {
    p_include_actions: includeActions,
  })
  if (error) throw error
  return (data ?? []) as SharedProject[]
}

export function useSharedProjects(includeActions = false) {
  const { user } = useSession()
  return useQuery({
    queryKey: [...sharedProjectsKey, user?.id, includeActions],
    staleTime: 30_000,
    enabled: Boolean(user),
    queryFn: () => listSharedProjects(includeActions),
  })
}

export function sharedProjectPath(
  project: SharedProject,
  tab: 'overview' | 'delivery' = 'overview',
) {
  return project.project_role === 'delivery'
    ? `/shared-projects/${project.project_id}/delivery`
    : `/workspace/${project.workspace_id}/project/${project.project_id}/${tab}`
}
