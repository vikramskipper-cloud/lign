import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useSession } from '@/auth/SessionProvider'
import type { SpaceRequirement, RequirementMetadata } from './model'
export async function listSpaceRequirements(
  projectId: string,
  space: string,
  signal?: AbortSignal,
) {
  const rows: SpaceRequirement[] = []
  let after: string | null = null
  for (;;) {
    const request = supabase.rpc('list_area_requirements', {
      p_project_id: projectId,
      p_area_id: space === 'all' || space === 'project' ? null : space,
      p_project_only: space === 'project',
      p_include_descendants: false,
      p_statuses: ['draft', 'active', 'archived', 'superseded'],
      p_limit: 100,
      p_after: after,
    })
    const r = await (signal ? request.abortSignal(signal) : request)
    if (r.error) throw r.error
    const page = r.data as {
      rows: SpaceRequirement[]
      nextCursor: string | null
    }
    rows.push(...page.rows)
    if (!page.nextCursor) break
    if (page.nextCursor === after)
      throw new Error('Requirement pagination stalled')
    after = page.nextCursor
  }
  return rows
}
export function useSpaceRequirements(
  projectId: string,
  space: string,
  enabled = true,
) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['project-space-requirements', user?.id, projectId, space],
    enabled: Boolean(user && projectId && enabled),
    refetchInterval: 30000,
    queryFn: ({ signal }) => listSpaceRequirements(projectId, space, signal),
  })
}
export function useRequirementMetadata(
  projectId: string,
  rows: SpaceRequirement[] | undefined,
) {
  const { user } = useSession()
  return useQuery({
    queryKey: [
      'project-space-metadata',
      user?.id,
      projectId,
      rows?.map((r) => r.id),
    ],
    enabled: Boolean(user && rows),
    refetchInterval: 30000,
    queryFn: async ({ signal }) => {
      const result: Record<string, RequirementMetadata> = {}
      // Only read IDs returned by the authoritative, permission-filtered list RPC.
      for (let i = 0; i < (rows?.length ?? 0); i += 100) {
        const r = await supabase
          .from('requirements')
          .select('id,description,source_ref')
          .eq('project_id', projectId)
          .in(
            'id',
            rows!.slice(i, i + 100).map((r) => r.id),
          )
          .abortSignal(signal)
        if (r.error) throw r.error
        for (const row of r.data ?? []) result[row.id] = row
      }
      return result
    },
  })
}
export function useRefreshRequirements() {
  const qc = useQueryClient()
  return async () => {
    await Promise.all(
      [
        'requirement-brief-baselines',
        'brief-reconciliation',
        'brief-item-agreements',
        'project-space-requirements',
        'project-space-metadata',
        'space-design-coverage',
        'design-requirement-checklist',
        'project-areas',
        'area-requirements',
        'requirement-areas',
        'brief-tracked-requirements',
        'requirements',
        'requirement',
        'project-brief',
        'brief-readiness',
      ].map((key) => qc.invalidateQueries({ queryKey: [key] })),
    )
  }
}
export interface RequirementBaseline {
  requirementId: string
  itemId: string
  included: boolean
  revisionId: string | null
  revisionNumber: number | null
  agreed: boolean
  eligible: boolean
  applied: boolean
  changed: boolean
  token: string
}
export function useRequirementBaselines(projectId: string, enabled = true) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['requirement-brief-baselines', user?.id, projectId],
    enabled: Boolean(user && projectId && enabled),
    refetchInterval: 15000,
    queryFn: async () => {
      const r = await supabase.rpc('get_requirement_brief_baselines', {
        p_project_id: projectId,
      })
      if (r.error) throw r.error
      return (r.data ?? []) as RequirementBaseline[]
    },
  })
}
export function baselineLabel(row: RequirementBaseline | undefined) {
  if (!row) return 'Not in brief'
  if (row.changed)
    return 'Changed since ' + (row.agreed ? 'agreement' : 'request')
  if (row.agreed && !row.eligible)
    return 'Previously agreed · review current brief'
  if (row.agreed && row.applied) return 'Agreed in brief'
  if (row.agreed) return 'Agreed · review activation'
  if (row.revisionId) return 'Awaiting agreement'
  return row.included ? 'Proposed in brief' : 'Not in current brief'
}
