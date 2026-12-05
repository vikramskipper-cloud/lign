import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import type { AssessmentStatus } from '@/features/requirements/queries'

export interface CheckContext {
  code: string
  title: string
  status: 'draft' | 'active'
  check: string
  areas: { id: string; path: string }[]
  brief: {
    revisionId: string
    number: number
    itemId: string
    changed: boolean
  } | null
}

export interface CheckResult {
  status: AssessmentStatus
  note: string | null
  at: string
  annotationId: string | null
}

export interface ChecklistRow {
  id: string
  context: CheckContext
  token: string
  result: (CheckResult & { needsRecheck: boolean }) | null
}

export interface DesignChecklist {
  areaIds: string[]
  rows: ChecklistRow[]
  history: (CheckResult & { id: string; context: CheckContext })[]
}

export const checkLabels: Record<AssessmentStatus, string> = {
  satisfied: 'Matches requirement',
  partial: 'Partly matches',
  not_satisfied: 'Needs changes',
  not_applicable: 'Not applicable',
}

export function useDesignChecklist(versionId: string) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['design-requirement-checklist', versionId, user?.id],
    enabled: Boolean(user && versionId),
    refetchInterval: 30_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .rpc('get_design_requirement_checklist', { p_version_id: versionId })
        .abortSignal(signal)
      if (error) throw error
      return data as DesignChecklist
    },
  })
}

export function useSpaceDesignCoverage(
  projectId: string,
  areaId: string | null,
  enabled: boolean,
) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['space-design-coverage', projectId, areaId, user?.id],
    enabled: Boolean(user && enabled),
    refetchInterval: 30_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .rpc('get_space_design_coverage', {
          p_project_id: projectId,
          p_area_id: areaId,
        })
        .abortSignal(signal)
      if (error) throw error
      return data as {
        summary: { total: number; linked: number; verified: number }
        requirements: Record<string, { designs: number; verified: number }>
        designs: {
          id: string
          name: string
          versionId: string | null
          sequence: number | null
        }[]
      } | null
    },
  })
}
