import '@/features/organization/navigation.css'
import { Link } from 'react-router'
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
        </div>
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
        <p>No projects have been shared with you yet.</p>
      ) : (
        <div className="space-y-6">
          {[...studios].map(([key, group]) => (
            <section
              key={key}
              className="overflow-hidden rounded-xl border border-[#e7e1d7] bg-white"
            >
              <h2 className="border-b border-[#efeae2] bg-[#fbf9f6] px-5 py-4 font-semibold">
                {group[0].organization_name}
              </h2>
              <ul className="divide-y divide-[#efeae2]">
                {group.map((project) => {
                  const deliveryOnly = project.project_role === 'delivery'
                  const review = project.pending_review ?? 0
                  const approval = project.pending_approval ?? 0
                  const issued = project.issued_packages ?? 0
                  const packages =
                    issued === 1
                      ? '1 issued package'
                      : `${issued} issued packages`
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
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#5e5950]">
                          <span>{project.workspace_name}</span>
                          <span className="rounded-full bg-[#f3efe8] px-2 py-0.5 text-xs font-medium text-[#4a463f]">
                            {roles[project.project_role] ??
                              'Project participant'}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                        {review > 0 && (
                          <span className="rounded-full bg-[#fbede5] px-2 py-1 text-[#9a3412]">
                            {review} to review
                          </span>
                        )}
                        {approval > 0 && (
                          <span className="rounded-full bg-[#fbede5] px-2 py-1 text-[#9a3412]">
                            {approval} to approve
                          </span>
                        )}
                        {issued > 0 &&
                          (deliveryOnly ? (
                            <span className="text-[#5e5950]">{packages}</span>
                          ) : (
                            <Link
                              to={sharedProjectPath(project, 'delivery')}
                              className="auth-link inline-flex min-h-10 items-center"
                              aria-label={`View ${packages} for ${project.project_name}`}
                            >
                              {packages} →
                            </Link>
                          ))}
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
