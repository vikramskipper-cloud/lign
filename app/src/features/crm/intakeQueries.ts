import { useQueries } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { crmRpc } from './queries'

export type IntakeChannel = 'form' | 'webhook'
export type IntakeStatus = { enabled: boolean; token: string | null }

export function intakeStatusQuery(userId: string | undefined, workspace: string, channel: IntakeChannel) {
  return {
    queryKey: ['crm-intake', userId, workspace, channel],
    queryFn: () => crmRpc<IntakeStatus>('crm_manage_intake', { p_workspace: workspace, p_channel: channel, p_action: 'status' }),
  }
}

export function useConnectedForms(workspaces: string[]) {
  const { user } = useSession()
  return useQueries({
    queries: workspaces.map((workspace) => intakeStatusQuery(user?.id, workspace, 'form')),
    combine: (results) => workspaces.filter((_, index) => results[index].data?.enabled),
  })
}
