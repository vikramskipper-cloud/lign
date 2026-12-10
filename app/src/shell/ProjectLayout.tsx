import { lazy, Suspense, useEffect, useState } from 'react'
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useSession } from '@/auth/SessionProvider'
import {
  Link,
  Navigate,
  Outlet,
  useLocation,
  useParams,
  useNavigate,
} from 'react-router'
import { LoadingPage } from '@/ui/loading-page'
import { useProject } from '@/shell/queries'
import { useRouteWorkspaceId } from './useRouteWorkspaceId'
import { useProjectCapabilities } from '@/lib/capabilities'
import { useWorkspace } from './queries'
import { useMyOrganizations } from './orgQueries'
import { ProjectHeader } from '@/features/projects/ProjectHeader'
import { rememberProjectsPath, savedProjectsPath } from '@/features/projects/portfolioReturn'
import { useProjectSummary } from '@/features/oversight/hub'
import { useProjectMilestones } from '@/features/projects/projectPresentationQueries'
import type { ProjectJourney } from '@/features/projects/projectOverviewModel'
import type { ProjectPageContext, ProjectStatusAction } from '@/features/projects/projectPageContext'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogHeader,
} from '@/ui/dialog'
import { toast } from 'sonner'
import { humanizeError } from '@/features/shared/errors'
import { qk } from '@/lib/queryKeys'
import '@/features/projects/project-page.css'
const EditProjectDialog = lazy(() =>
  import('@/features/projects/EditProjectDialog').then((m) => ({
    default: m.EditProjectDialog,
  })),
)
const ProjectClientInvite = lazy(() =>
  import('@/features/projects/ProjectClientInvite').then((m) => ({
    default: m.ProjectClientInvite,
  })),
)
import { AccessDeniedPage } from '@/shell/AccessDenied'

/**
 * Loads the project + capability map by URL params. Gates all inner routes on:
 *   1. project actually exists AND the URL's workspace matches its workspace
 *   2. caller has `project.view` (the entry-level capability)
 */
export function ProjectLayout() {
  const { ws_id: routeWorkspaceId, proj_id } = useParams<{
    ws_id: string
    proj_id: string
  }>()
  const ws_id = useRouteWorkspaceId()

  const qc = useQueryClient(),
    navigate = useNavigate()
  const { user } = useSession()
  const location = useLocation()
  const workspace = useWorkspace(ws_id)
  const project = useProject(proj_id)
  const caps = useProjectCapabilities(proj_id ?? '', ws_id ?? '')

  const section =
    (
      location.pathname.split(`/project/${proj_id}/`)[1] ??
      location.pathname.split(`/projects/${proj_id}/`)[1]
    )?.split('/')[0] ?? ''
  const designSection = [
    'designs',
    'design-plan',
    'asset',
    'deliverables',
    'deliverable',
    'reviews',
    'review',
    'approvals',
    'approval',
    'delivery',
    'releases',
    'release',
  ].includes(section)
  const ready = useQuery({
    queryKey: ['project-setup', user?.id, proj_id],
    enabled: Boolean(user && proj_id && caps.data?.['project.view']),
    refetchInterval: 15000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_project_journey', {
        p_project_id: proj_id,
      })
      if (error) throw error
      return data as ProjectJourney
    },
  })
  const summary = useProjectSummary(
    caps.data?.['project.view'] ? proj_id : undefined,
  )
  const milestones = useProjectMilestones(
    ws_id ?? '',
    proj_id ?? '',
    summary.data,
    Boolean(ready.data?.designReady),
  )
  const legacyMilestones = milestones.data?.mode === 'legacy'
  const organizationId = workspace.data?.organization_id
  const studios = useMyOrganizations()
  const isStudioMember = studios.data?.some((studio) => studio.id === organizationId)
  const projectsFrom = new URLSearchParams(location.search).get('projectsFrom')
  const projectsPath = isStudioMember ? savedProjectsPath(organizationId, projectsFrom) : '/shared-projects'
  useEffect(() => {
    if (isStudioMember && organizationId && projectsFrom) rememberProjectsPath(organizationId, projectsFrom)
  }, [isStudioMember, organizationId, projectsFrom])

  const [editOpen, setEditOpen] = useState(false),
    [inviteOpen, setInviteOpen] = useState(false),
    [status, setStatus] = useState<ProjectStatusAction | null>(null),
    [reopenReason, setReopenReason] = useState(''),
    [loseEnquiry, setLoseEnquiry] = useState(false),
    [lostReason, setLostReason] = useState('')
  useEffect(() => {
    setEditOpen(false)
    setInviteOpen(false)
    setStatus(null)
    setReopenReason('')
    setLoseEnquiry(false)
    setLostReason('')
  }, [proj_id])
  const exitingProject = status === 'closed' || status === 'archived'
  const linkedEnquiry = useQuery({
    queryKey: ['crm', 'project-open-enquiry', user?.id, proj_id],
    enabled: Boolean(proj_id && exitingProject && isStudioMember),
    staleTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('crm_project_open_enquiry', { p_project: proj_id })
      if (error) throw error
      return data as { id: string; title: string } | null
    },
  })
  const updateStatus = useMutation({
    mutationFn: async () => {
      if (!status || !proj_id) return
      if (status === 'reopen') {
        const { error } = await supabase.rpc('reopen_project', {
          p_project_id: proj_id,
          p_reason: reopenReason.trim(),
        })
        if (error) throw error
        return
      }
      if (exitingProject && loseEnquiry) {
        if (!linkedEnquiry.data) throw new Error('The linked enquiry changed. Reopen this dialog and review its stage.')
        const { error } = await supabase.rpc('crm_close_project_and_lose_enquiry', {
          p_project: proj_id, p_enquiry: linkedEnquiry.data.id, p_status: status, p_reason: lostReason.trim(),
        })
        if (error) throw error
        return
      }
      const { error } = await supabase
        .from('projects')
        .update(
          status === 'archived'
            ? { status, archived_at: new Date().toISOString() }
            : { status },
        )
        .eq('id', proj_id)
        .select('id')
        .single()
      if (error) throw error
    },
    onSuccess: async () => {
      toast.success(
        status === 'archived'
          ? 'Project archived'
          : status === 'closed'
            ? legacyMilestones ? 'Project marked complete' : 'Project closed'
            : status === 'reopen'
              ? 'Project reopened'
              : status === 'on_hold'
                ? 'Project put on hold'
                : 'Project resumed',
      )
      const archived = status === 'archived'
      setStatus(null)
      if (archived)
        navigate(projectsPath)
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.project(proj_id!) }),
        qc.invalidateQueries({ queryKey: qk.projects(ws_id!) }),
        ...[
          'overview-project',
          'overview-hub',
          'home',
          'studio-overview',
          'project-portfolio',
          'project-portfolio-details',
          'shared-projects',
          'crm',
          'notification',
        ].map((key) => qc.invalidateQueries({ queryKey: [key] })),
      ])
    },
    onError: (e) => toast.error(humanizeError(e)),
  })
  useEffect(() => {
    if (ready.data?.designReady)
      void qc.invalidateQueries({
        queryKey: ['project', proj_id, 'capabilities'],
      })
  }, [ready.data?.designReady, proj_id, qc])
  if (
    project.isLoading ||
    caps.isLoading ||
    (!routeWorkspaceId && workspace.isLoading)
  )
    return <LoadingPage />
  if (project.isError || !project.data)
    return (
      <Navigate
        to={routeWorkspaceId ? `/workspace/${ws_id}/projects` : '/projects'}
        replace
      />
    )

  // Workspace mismatch (e.g. someone hand-typed a wrong ws_id for a real project id)
  if (project.data.workspace_id !== ws_id) {
    return (
      <Navigate
        to={`/workspace/${project.data.workspace_id}/project/${proj_id}/overview`}
        replace
      />
    )
  }

  if ((!routeWorkspaceId && !workspace.data) || !caps.data?.['project.view']) {
    return <AccessDeniedPage capability="project.view" />
  }

  const context: ProjectPageContext = {
    project: project.data,
    workspace: workspace.data,
    caps: caps.data,
    journey: ready.data,
    summary,
    milestones,
    openEdit: () => setEditOpen(true),
    openInvite: () => setInviteOpen(true),
    canInvite: Boolean(caps.data['project.manage_access']),
  }
  let content = <Outlet context={context} />
  if (designSection) {
    if (ready.isLoading) content = <LoadingPage />
    else if (ready.isError)
      content = (
        <div className="p-6">
          <p role="alert">Could not check brief agreement.</p>
          <button
            className="auth-link mt-3"
            onClick={() => void ready.refetch()}
          >
            Try again
          </button>
        </div>
      )
    else if (!ready.data?.designReady)
      content = (
        <div className="mx-auto max-w-3xl space-y-3 p-6">
          <h1 className="text-xl font-semibold">
            {ready.data?.briefReady
              ? 'Accept the proposal before detailed design'
              : 'Agree the brief before design work'}
          </h1>
          <p>
            {ready.data?.briefReady
              ? 'Prepare the design proposal, review it internally and have the assigned approver accept its exact revision.'
              : 'Gather requirements and references, then agree the full brief or activate accepted items for a scoped proposal.'}
          </p>
          <p>
            Project people, requirements and reference boards remain available.
          </p>
          <Link
            className="auth-link inline-block"
            to={`/workspace/${ws_id}/project/${proj_id}/${ready.data?.briefReady ? 'proposal' : 'brief'}`}
          >
            {ready.data?.briefReady
              ? 'Open design proposal'
              : 'Open project brief'}
          </Link>
        </div>
      )
  }
  return (
    <div className="project-page-frame">
      <ProjectHeader
        context={context}
        onStatus={(action) => {
          setReopenReason('')
          setLoseEnquiry(false)
          setLostReason('')
          setStatus(action)
        }}
        projectsPath={projectsPath}
      />
      <div className="project-page-content">{content}</div>
      {editOpen && (
        <Suspense fallback={null}>
          <EditProjectDialog
            project={project.data}
            open
            onOpenChange={setEditOpen}
          />
        </Suspense>
      )}
      {inviteOpen && context.canInvite && (
        <Suspense fallback={<p role="status">Loading invitation…</p>}>
          <ProjectClientInvite
            project={project.data}
            workspace={workspace.data}
            onClose={() => setInviteOpen(false)}
          />
        </Suspense>
      )}
      <Dialog
        open={Boolean(status)}
        onOpenChange={(open) => {
          if (!open && !updateStatus.isPending) setStatus(null)
        }}
      >
        <DialogContent size="md" className="lign-warm project-dialog" dismissDisabled={updateStatus.isPending}>
          <DialogHeader>
            <DialogTitle>
              {status === 'reopen'
                ? 'Reopen this project?'
                : status === 'archived'
                  ? 'Archive this project?'
                  : status === 'closed'
                    ? legacyMilestones
                      ? 'Mark this project complete?'
                      : 'Close this project?'
                    : status === 'on_hold'
                      ? 'Put this project on hold?'
                      : 'Resume this project?'}
            </DialogTitle>
            <DialogDescription>
              {status === 'reopen'
                ? 'The project moves back to Active projects. Its issued packages and prior approvals stay in the delivery record.'
                : status === 'archived'
                  ? 'The project is hidden from active lists. Its work and decisions remain in the record.'
                  : status === 'closed' && !legacyMilestones
                    ? 'The project status will become Closed. Delivery progress is based on issued packages.'
                    : 'This updates project status. Existing brief, proposal and design approval requirements stay in place.'}
            </DialogDescription>
          </DialogHeader>
          <form className="modal-form" onSubmit={(event) => {
            event.preventDefault()
            if (!updateStatus.isPending) updateStatus.mutate()
          }}>
            {status === 'reopen' && (
              <DialogBody>
                <label htmlFor="project-reopen-reason">Why are you reopening this project?</label>
                <textarea
                  id="project-reopen-reason"
                  className="w-full p-3"
                  rows={3}
                  required
                  maxLength={500}
                  value={reopenReason}
                  onChange={(event) => setReopenReason(event.target.value)}
                  placeholder="e.g. Client requested a change to the counter after handoff"
                />
              </DialogBody>
            )}
            {exitingProject && linkedEnquiry.data && (
              <DialogBody>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={loseEnquiry} onChange={(event) => setLoseEnquiry(event.target.checked)} />
                  Mark the linked enquiry as lost
                </label>
                {loseEnquiry && <label className="grid gap-2">
                  Reason for marking {linkedEnquiry.data.title} as lost
                  <input required maxLength={500} value={lostReason} onChange={(event) => setLostReason(event.target.value)} />
                </label>}
              </DialogBody>
            )}
            <DialogFooter>
              <button
                data-modal-cancel
                type="button"
                className="project-text"
                disabled={updateStatus.isPending}
                onClick={() => setStatus(null)}
              >
                Cancel
              </button>
              <button
                data-modal-primary
                type="submit"
                className="project-primary"
                disabled={updateStatus.isPending || (status === 'reopen' && !reopenReason.trim())
                  || (exitingProject && isStudioMember && linkedEnquiry.isLoading) || (loseEnquiry && !lostReason.trim())}
              >
                {updateStatus.isPending ? 'Saving…' : status === 'reopen' ? 'Reopen project' : 'Confirm'}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

ProjectLayout.handle = { navMode: 'project' as const }

export const Component = ProjectLayout
