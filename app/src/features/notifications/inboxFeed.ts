import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { matchesUpdate, type UpdateFilters, type UpdateTab } from './inboxModel'
import type { InboxFilters, InboxResponse } from './types'
export async function readUpdatePage(
  org: string,
  workspace: string | undefined,
  tab: UpdateTab | 'archived',
  serverFilters: InboxFilters,
  localFilters: UpdateFilters,
  cursor: InboxResponse['next_cursor'],
  signal?: AbortSignal,
): Promise<InboxResponse> {
  let next = cursor,
    last: InboxResponse
  const rows: InboxResponse['rows'] = []
  do {
    const { data, error } = await supabase
      .rpc('list_organization_notifications', {
        p_organization_id: org,
        p_workspace_id: workspace ?? null,
        p_tab: tab,
        p_filters: serverFilters,
        p_before: next?.created_at ?? null,
        p_before_id: next?.id ?? null,
        p_limit: 50,
      })
      .abortSignal(signal ?? new AbortController().signal)
    if (error) throw error
    last = data as InboxResponse
    rows.push(...last.rows.filter((n) => matchesUpdate(n, localFilters)))
    if (
      last.next_cursor &&
      next?.id === last.next_cursor.id &&
      next.created_at === last.next_cursor.created_at
    )
      throw new Error('The update feed could not advance. Please retry.')
    next = last.next_cursor
  } while (next && rows.length < 30)
  return { ...last, rows }
}
export function useUpdateFeed(
  org: string | undefined,
  workspace: string | undefined,
  tab: UpdateTab | 'archived',
  serverFilters: InboxFilters,
  filters: UpdateFilters,
  enabled: boolean,
) {
  const { user } = useSession()
  return useInfiniteQuery({
    queryKey: [
      'notification',
      'updates-feed',
      user?.id,
      org,
      workspace,
      tab,
      serverFilters,
      filters.project,
      filters.type,
    ],
    enabled: Boolean(user && org && enabled),
    initialPageParam: null as InboxResponse['next_cursor'],
    refetchInterval: 30_000,
    queryFn: ({ pageParam, signal }) =>
      readUpdatePage(
        org!,
        workspace,
        tab,
        serverFilters,
        filters,
        pageParam,
        signal,
      ),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  })
}
export function useMentionCount(
  org?: string,
  workspace?: string,
  enabled = true,
) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['notification', 'mention-count', user?.id, org, workspace],
    enabled: enabled && Boolean(user && org),
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        'list_organization_notifications',
        {
          p_organization_id: org,
          p_workspace_id: workspace ?? null,
          p_tab: 'mentions',
          p_limit: 1,
        },
      )
      if (error) throw error
      return (data as InboxResponse).facets.total_count
    },
  })
}
export interface InboxProject {
  id: string
  name: string
  workspace_id: string
  archived_at: string | null
}
export function useInboxProjects(org?: string) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['inbox-projects', user?.id, org],
    enabled: Boolean(user && org),
    queryFn: async ({ signal }) => {
      const rows: InboxProject[] = []
      for (let start = 0; ; start += 1000) {
        const { data, error } = await supabase
          .from('projects')
          .select(
            'id,name,workspace_id,archived_at,workspace:workspaces!inner(organization_id,status)',
          )
          .eq('workspace.organization_id', org!)
          .eq('workspace.status', 'active')
          .order('name')
          .order('id')
          .range(start, start + 999)
          .abortSignal(signal)
        if (error) throw error
        rows.push(...(data as unknown as InboxProject[]))
        if (data.length < 1000) return rows
      }
    },
  })
}
