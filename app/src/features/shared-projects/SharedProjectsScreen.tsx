import '@/features/organization/navigation.css'
import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router'
import { useMyOrganizations } from '@/shell/orgQueries'
import {
  useSharedProjects,
  sharedProjectPath,
  type SharedProject,
} from './queries'

const roles: Record<string, string> = {
  approver: 'Approver',
  reviewer: 'Reviewer',
  observer: 'Viewer',
  contributor: 'Contributor',
  lead: 'Project lead',
  delivery: 'Delivery recipient',
}

export function Component() {
  const projects = useSharedProjects(true)
  const { data: memberships } = useMyOrganizations()
  const ownStudio = memberships?.length === 1 ? memberships[0] : undefined
  const studios = new Map<string, SharedProject[]>()
  for (const project of projects.data ?? []) {
    const key = project.organization_id ?? project.workspace_id
    const group = studios.get(key)
    if (group) group.push(project)
    else studios.set(key, [project])
  }
  return (
    <div className="management-page">
      <header className="management-heading">
        <div>
          <h1>Shared projects</h1>
          <p>Projects you’ve been invited to, grouped by the studio leading the work.</p>
        </div>
        {ownStudio && <Link className="management-button" to={`/overview?org=${ownStudio.id}`}>Back to {ownStudio.name}</Link>}
      </header>
      {projects.isPending ? (
        <p role="status">Loading shared projects…</p>
      ) : projects.isError ? (
        <div role="alert">
          <p>Could not load shared projects.</p>
          <button
            className="management-button"
            onClick={() => void projects.refetch()}
          >
            Retry
          </button>
        </div>
      ) : studios.size === 0 ? (
        <section className="management-card p-5">
          <p>No projects have been shared with you yet.</p>
        </section>
      ) : (
        <div className="space-y-6">
          {[...studios].map(([key, group]) => (
            <section
              key={key}
              className="overflow-hidden rounded-xl border border-[var(--line)] bg-white"
            >
              <h2 className="border-b border-[var(--paper-2)] bg-[var(--paper)] px-5 py-4 font-semibold">
                {group[0].organization_name}
              </h2>
              <ul className="divide-y divide-[var(--line)]">
                {group.map((project) => {
                  const deliveryOnly = project.project_role === 'delivery'
                  const review = project.pending_review ?? 0
                  const approval = project.pending_approval ?? 0
                  const issued = project.issued_packages ?? 0
                  const hasTasks = review > 0 || approval > 0
                  const showDelivery = deliveryOnly || (!hasTasks && issued > 0)
                  const action = showDelivery ? 'Open issued packages' : hasTasks ? 'View next steps' : 'Open project'
                  return (
                    <li
                      key={project.project_id}
                      className="grid items-center gap-x-4 gap-y-2 px-5 py-3 md:grid-cols-[minmax(0,1fr)_auto]"
                    >
                      <div>
                        <Link
                          to={sharedProjectPath(project)}
                          className="auth-link inline-flex min-h-10 items-center break-words font-medium"
                        >
                          {project.project_name}
                        </Link>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[var(--muted)]">
                          <span>{project.workspace_name}</span>
                          <span className="rounded-full bg-[var(--paper-2)] px-2 py-0.5 text-xs font-medium text-[var(--text-2)]">
                            {roles[project.project_role] ??
                              'Project participant'}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                        {review > 0 && (
                          <span className="rounded-full bg-[var(--lilac)] px-2 py-1 text-[var(--violet-text)]">
                            {review} to review
                          </span>
                        )}
                        {approval > 0 && (
                          <span className="rounded-full bg-[var(--lilac)] px-2 py-1 text-[var(--violet-text)]">
                            {approval} to approve
                          </span>
                        )}
                        {issued > 0 && <span className="text-[var(--muted)]">{issued} issued {issued === 1 ? 'package' : 'packages'}</span>}
                        <Link
                          to={sharedProjectPath(project, showDelivery ? 'delivery' : 'overview')}
                          className="management-button"
                          aria-label={`${action} for ${project.project_name}`}
                        >
                          {action} <ArrowRight size={14} aria-hidden="true" />
                        </Link>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
