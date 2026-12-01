import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import type {
  ApprovalDashboardRow,
  ApprovalDetail,
} from '@/features/approvals/queries'
import type { ReleaseDashboardRow } from '@/features/releases/queries'
import type { ProjectSummary } from '@/features/oversight/hub'
export interface ProjectMilestones {
  designApproved: boolean
  deliveryRecorded: boolean
  designDecision: ApprovalDashboardRow | null
  approvalDetail: ApprovalDetail | null
  versionCount: number
  scope: 'current' | 'shared'
  release: ReleaseDashboardRow | null
}
export function useProjectMilestones(
  workspaceId: string,
  projectId: string,
  summary: ProjectSummary | undefined,
  enabled: boolean,
) {
  const { user } = useSession()
  return useQuery({
    queryKey: [
      'project-milestones',
      user?.id,
      projectId,
      summary?.internal,
      summary?.shared.map((v) => v.id + ':' + (v.decisionStatus ?? '')),
    ],
    enabled: Boolean(user && projectId && summary && enabled),
    refetchInterval: 30000,
    queryFn: async ({ signal }): Promise<ProjectMilestones> => {
      const approvals = async () => {
        const rows: ApprovalDashboardRow[] = []
        let cursor: ApprovalDashboardRow | undefined
        for (;;) {
          const r = await supabase
            .rpc('list_approvals_dashboard', {
              p_ws_id: workspaceId,
              p_proj_id: projectId,
              p_view: 'recent',
              p_limit: 100,
              p_cursor_updated_at: cursor?.out_updated_at ?? null,
              p_cursor_id: cursor?.out_id ?? null,
            })
            .abortSignal(signal)
          if (r.error) throw r.error
          const page = (r.data ?? []) as ApprovalDashboardRow[]
          rows.push(...page)
          if (page.length < 100) break
          const next = page[page.length - 1]
          if (cursor?.out_id === next.out_id)
            throw new Error('Approval pagination stalled')
          cursor = next
        }
        return rows
      }
      const versions = async () => {
        if (!summary?.internal) return summary?.shared.map((v) => v.id) ?? []
        const rows: (string | null)[] = []
        for (let offset = 0; ; offset += 1000) {
          const r = await supabase
            .from('design_assets')
            .select('current_version_id')
            .eq('project_id', projectId)
            .is('archived_at', null)
            .neq('status', 'archived')
            .order('id')
            .range(offset, offset + 999)
            .abortSignal(signal)
          if (r.error) throw r.error
          rows.push(...(r.data ?? []).map((v) => v.current_version_id))
          if ((r.data?.length ?? 0) < 1000) break
        }
        return rows
      }
      const released = async () => {
        const r = await supabase
          .rpc('list_releases_dashboard', {
            p_ws_id: workspaceId,
            p_proj_id: projectId,
            p_view: 'released',
            p_release_type_filter: ['final'],
            p_limit: 1,
          })
          .abortSignal(signal)
        if (r.error) throw r.error
        return ((r.data ?? []) as ReleaseDashboardRow[])[0] ?? null
      }
      const [all, versionIds, release] = await Promise.all([
        approvals(),
        versions(),
        released(),
      ])
      const latest = [...all].sort(
        (a, b) =>
          b.out_created_at.localeCompare(a.out_created_at) ||
          b.out_id.localeCompare(a.out_id),
      )
      const decisions = versionIds.map((id) =>
        id ? latest.find((a) => a.out_version_id === id) : undefined,
      )
      const designApproved =
        versionIds.length > 0 &&
        decisions.every((a) => a?.out_status === 'approved')
      const selected =
        decisions.find(
          (a) =>
            a && ['pending', 'in_progress', 'rejected'].includes(a.out_status),
        ) ??
        decisions.find((a) => a?.out_status === 'approved') ??
        latest[0] ??
        null
      let detail: ApprovalDetail | null = null
      if (selected) {
        const r = await supabase
          .rpc('get_approval', { p_approval_request_id: selected.out_id })
          .abortSignal(signal)
        if (r.error) throw r.error
        detail = r.data as ApprovalDetail | null
      }
      return {
        designApproved,
        deliveryRecorded: Boolean(release),
        designDecision: selected ?? null,
        approvalDetail: detail,
        versionCount: versionIds.length,
        scope: summary?.internal ? 'current' : 'shared',
        release,
      }
    },
  })
}
