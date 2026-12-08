import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import type { DrawerNotification, DrawerType } from './drawerModel'

export interface DrawerCursor { created_at: string; id: string }
export interface DrawerPage {
  rows: DrawerNotification[]
  unread_count: number
  next_cursor: DrawerCursor | null
  projects: { id: string; name: string }[]
}

export async function fetchDrawer(org: string | null, options: {
  unread?: boolean
  archived?: boolean
  project?: string
  type?: DrawerType | ''
  cursor?: DrawerCursor | null
  id?: string
  limit?: number
  signal?: AbortSignal
} = {}) {
  let request = supabase.rpc('list_notification_drawer', {
    p_org: org,
    p_unread: options.unread ?? false,
    p_archived: options.archived ?? false,
    p_project: options.project || null,
    p_type: options.type || null,
    p_before: options.cursor?.created_at ?? null,
    p_before_id: options.cursor?.id ?? null,
    p_limit: options.limit ?? 20,
    p_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    p_notification_id: options.id ?? null,
  })
  if (options.signal) request = request.abortSignal(options.signal)
  const { data, error } = await request
  if (error) throw error
  return data as DrawerPage
}

export function useDrawerBadge(org: string | null, enabled: boolean) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['notification', 'drawer-badge', user?.id, org],
    enabled: Boolean(user && enabled),
    refetchInterval: 30_000,
    queryFn: ({ signal }) => fetchDrawer(org, { limit: 1, signal }).then((page) => page.unread_count),
  })
}

export function useDrawerFeed(org: string | null, filters: { unread: boolean; archived: boolean; project: string; type: DrawerType | '' }) {
  const { user } = useSession()
  return useInfiniteQuery({
    queryKey: ['notification', 'drawer-feed', user?.id, org, filters],
    enabled: Boolean(user),
    refetchInterval: 30_000,
    initialPageParam: null as DrawerCursor | null,
    queryFn: ({ pageParam, signal }) => fetchDrawer(org, { ...filters, cursor: pageParam, signal }),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  })
}

export function useDrawerActions(org: string | null) {
  const cache = useQueryClient()
  return useMutation({
    mutationFn: async ({ action, ids }: { action: 'read' | 'unread' | 'archive' | 'read_all'; ids?: string[] }) => {
      const { error } = await supabase.rpc('update_notification_drawer', { p_org: org, p_action: action, p_ids: ids ?? null })
      if (error) throw error
    },
    onSuccess: () => cache.invalidateQueries({ queryKey: ['notification'] }),
  })
}
