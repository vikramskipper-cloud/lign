import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { planningRpc } from '@/features/planning/queries'
import type { BriefField } from '@/features/briefs/model'

export interface RegionalDefaults {
  currency: string
  units: 'metric' | 'imperial'
  timeZone: string
  dateFormat: 'day-first' | 'month-first' | 'numeric'
}
export const defaultRegional: RegionalDefaults = {
  currency: 'USD', units: 'metric', timeZone: 'UTC', dateFormat: 'day-first',
}
export interface StudioPreferences {
  name: string
  logoPath: string | null
  website: string | null
  regional: Partial<RegionalDefaults>
  approvals: Partial<{ internalReview: boolean; partialBrief: boolean; clientSenders: string; reminderDays: number }>
  questions: Record<string, Omit<BriefField, 'answer'>[]>
  version: number
  canManage: boolean
  isOwner: boolean
  deletionRequested: boolean
}

export function studioLogo(path?: string | null) {
  return path ? supabase.storage.from('studio-logos').getPublicUrl(path).data.publicUrl : undefined
}

export function useStudioPreferences(org?: string) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['studio-preferences', user?.id, org],
    enabled: Boolean(user && org),
    queryFn: () => planningRpc<StudioPreferences | null>('get_organization_preferences', { p_org: org }),
  })
}

export function useProjectStudioBrand(project?: string) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['project-studio-brand', user?.id, project],
    enabled: Boolean(user && project),
    queryFn: () => planningRpc<{ name: string; logoPath: string | null; partialBrief: boolean } | null>(
      'get_project_studio_brand', { p_project: project },
    ),
  })
}
