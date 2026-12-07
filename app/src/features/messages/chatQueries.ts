import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'

export interface ChatScope {
  workspace_id: string
  project_id: string | null
}

export interface Chat extends ChatScope {
  title: string
  workspace_name: string
  last_message_at: string | null
  unread: boolean
}

export interface ChatMessage {
  id: number
  author_id: string
  author_name: string
  body: string
  mentions: string[]
  created_at: string
}

export const chatArgs = (chat: ChatScope) => ({
  p_workspace_id: chat.workspace_id,
  p_project_id: chat.project_id,
})

export const chatsKey = (userId?: string, org?: string) =>
  ['internal-chats', userId, org] as const

export function useInternalChats(org: string | undefined, enabled: boolean) {
  const { user } = useSession()
  return useQuery({
    queryKey: chatsKey(user?.id, org),
    enabled: Boolean(org && user && enabled),
    refetchInterval: 15_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .rpc('list_internal_chats', {
          p_organization_id: org,
        })
        .abortSignal(signal)
      if (error) throw error
      return (data ?? []) as Chat[]
    },
  })
}

export function useCanOpenInternalChat(workspace: string, project: string) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['can-open-internal-chat', user?.id, workspace, project],
    enabled: Boolean(user && workspace && project),
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .rpc('can_open_internal_chat', {
          p_workspace_id: workspace,
          p_project_id: project,
        })
        .abortSignal(signal)
      if (error) throw error
      return Boolean(data)
    },
  })
}

export function chatPath(
  org: string | null | undefined,
  chat: ChatScope,
  anchor?: number,
) {
  const params = new URLSearchParams({ workspace: chat.workspace_id })
  if (org) params.set('org', org)
  if (chat.project_id) params.set('project', chat.project_id)
  if (anchor) params.set('message', String(anchor))
  return `/messages?${params}`
}
