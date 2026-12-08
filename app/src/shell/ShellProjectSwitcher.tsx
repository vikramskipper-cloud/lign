import { useNavigate } from 'react-router'
import { FolderOpen } from 'lucide-react'
import { useProjectSummary } from '@/features/oversight/hub'
import { useProjectMilestones } from '@/features/projects/projectPresentationQueries'
import { isProjectDelivered } from '@/features/projects/projectOverviewModel'
import { DropdownMenuItem } from '@/ui/dropdown-menu'
import { useProject, useProjects } from './queries'
import { SearchableSwitcher } from './ShellSwitchers'

export default function ShellProjectSwitcher({ id, workspace, studioOrg }: { id: string; workspace?: string; studioOrg?: string }) {
  const navigate = useNavigate()
  const project = useProject(id).data
  const projects = useProjects(project?.workspace_id ?? workspace).data
  const summary = useProjectSummary(project?.id).data
  const milestones = useProjectMilestones(project?.workspace_id ?? '', project?.id ?? '', summary, Boolean(summary?.designReady))
  if (!project) return null
  const stage = summary && (milestones.data?.designApproved || isProjectDelivered(project.status, milestones.data) ? 'Delivery'
    : summary.designReady ? 'Design' : summary.briefReady ? 'Proposal' : 'Brief')
  const directory = studioOrg
    ? '/projects?' + new URLSearchParams({ org: studioOrg, workspace: project.workspace_id })
    : '/shared-projects'
  const rows = projects?.some((row) => row.id === project.id) ? projects : [project, ...(projects ?? [])]
  return <><span className="shell-divider" aria-hidden="true">/</span>
    <SearchableSwitcher label="Switch project" title={project.name} leading={<FolderOpen size={16} aria-hidden="true" />}
      current={id} badge={stage || undefined}
      options={rows.map((row) => ({ id: row.id, name: row.name, keywords: row.code ?? '', to: `/workspace/${row.workspace_id}/project/${row.id}/overview` }))}
      footer={<DropdownMenuItem onSelect={() => navigate(directory)}>All projects →</DropdownMenuItem>} />
  </>
}
