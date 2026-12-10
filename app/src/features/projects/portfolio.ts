import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import type { AttentionItem } from '@/features/oversight/hub'

export const projectStatuses = [
  { id: 'active', label: 'Active', empty: 'No active projects.' },
  { id: 'on_hold', label: 'On hold', empty: 'No projects on hold.' },
  { id: 'closed', label: 'Closed', empty: 'No closed projects yet.' },
  { id: 'all', label: 'All', empty: 'No projects yet.' },
  { id: 'archived', label: 'Archived', empty: 'No archived projects.' },
] as const

export type ProjectStatusFilter = (typeof projectStatuses)[number]['id']

export interface PortfolioProject {
  id: string
  name: string
  code: string | null
  workspace_id: string
  workspace_name: string
  updated_at: string
  status: string
}

type PortfolioPage = {
  rows: PortfolioProject[]
  workspaces: { id: string; name: string }[]
  counts: Record<ProjectStatusFilter, number>
  total: number
  pages: number
  page: number
  filters?: { leads: { id: string; name: string }[]; types: string[] }
}

type ProjectDetails = {
  lead: string
  phase: string
  actions: AttentionItem[]
  readyToIssue: boolean
  canIssue: boolean
}

export function usePortfolioProjects(
  orgId: string | undefined,
  workspaceId: string,
  status: ProjectStatusFilter,
  search: string,
  page: number,
  filters?: { lead: string; type: string },
) {
  const { user } = useSession()
  const scope = [user?.id, orgId, workspaceId, status, search]
  return useQuery<PortfolioPage>({
    queryKey: ['project-portfolio', ...scope, filters?.lead, filters?.type, page],
    enabled: Boolean(user && orgId),
    placeholderData: (previous, query) =>
      scope.every((part, index) => part === query?.queryKey[index + 1])
        ? previous
        : undefined,
    refetchInterval: 30_000,
    queryFn: async ({ signal }): Promise<PortfolioPage> => {
      const { data, error } = await supabase
        .rpc(filters ? 'list_studio_projects_filtered' : 'list_studio_projects', {
          p_org_id: orgId,
          p_workspace_id: workspaceId || null,
          p_status: status,
          p_search: search,
          p_page: page,
          ...(filters ? { p_lead: filters.lead || null, p_type: filters.type || null } : {}),
        })
        .abortSignal(signal)
      if (error) throw error
      return data as PortfolioPage
    },
  })
}

export function usePortfolioProjectDetails(
  orgId: string | undefined,
  ids: string[],
) {
  const { user } = useSession()
  const projectIds = [...ids].sort()
  return useQuery({
    queryKey: ['project-portfolio-details', user?.id, orgId, projectIds],
    enabled: Boolean(user && orgId && projectIds.length),
    refetchInterval: 30_000,
    queryFn: async ({ signal }): Promise<Record<string, ProjectDetails>> => {
      const { data, error } = await supabase
        .rpc('get_studio_project_list_details', {
          p_org_id: orgId,
          p_project_ids: projectIds,
        })
        .abortSignal(signal)
      if (error) throw error
      return data as Record<string, ProjectDetails>
    },
  })
}
