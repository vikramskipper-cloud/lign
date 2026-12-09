import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { crmRpc } from './queries'

export interface CrmModule {
  enabled: boolean
  allowed: boolean
  canManage: boolean
  access: 'owners_admins' | 'all_members'
}

export function isModuleEnabled(org: CrmModule | null | undefined, module: 'crm') {
  return module === 'crm' && org?.enabled === true
}

export function useCrmModule(org?: string) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['crm-module', user?.id, org],
    enabled: Boolean(user && org),
    queryFn: () => crmRpc<CrmModule | null>('crm_get_module', { p_org: org }),
  })
}
