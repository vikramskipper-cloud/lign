import { useOutletContext } from 'react-router'
import type { ProjectRow, WorkspaceRow } from '@/shell/queries'
import type { CapabilityMap } from '@/types/capabilities'
import type { useProjectSummary } from '@/features/oversight/hub'
import type { useProjectMilestones } from './projectPresentationQueries'
import type { ProjectJourney } from './projectOverviewModel'
export type ProjectStatusAction = 'on_hold' | 'closed' | 'active' | 'archived' | 'reopen'
export interface ProjectPageContext {
  project: ProjectRow
  workspace: WorkspaceRow | null | undefined
  caps: CapabilityMap
  journey: ProjectJourney | undefined
  summary: ReturnType<typeof useProjectSummary>
  milestones: ReturnType<typeof useProjectMilestones>
  openEdit: () => void
  openInvite: () => void
  canInvite: boolean
}
export const useProjectPage = () => useOutletContext<ProjectPageContext>()
