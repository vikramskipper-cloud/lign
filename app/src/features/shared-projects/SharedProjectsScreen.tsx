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
          <p>Projects you’ve been invited to across studios.</p>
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
              <h2 className="border-b border-[#efeae2] px-5 py-4 font-semibold">
                {group[0].organization_name}
              </h2>
              <ul className="divide-y divide-[#efeae2]">
                {group.map((project) => {
                  const updates = [
                    project.pending_review
                      ? `${project.pending_review} to review`
                      : '',
                    project.pending_approval
                      ? `${project.pending_approval} to approve`
                      : '',
                    project.issued_packages
                      ? `${project.issued_packages} issued ${project.issued_packages === 1 ? 'package' : 'packages'}`
                      : '',
                  ].filter(Boolean)
                  return (
                    <li
                      key={project.project_id}
                      className="flex flex-wrap items-center justify-between gap-x-4 px-5 py-2"
                    >
                      <div>
                        <Link
                          to={sharedProjectPath(project)}
                          className="auth-link inline-flex min-h-10 items-center"
                        >
                          {project.project_name}
                        </Link>
                        <p className="pb-2 text-sm text-[#5e5950]">
                          {project.workspace_name} ·{' '}
                          {roles[project.project_role] ?? 'Project participant'}
                        </p>
                      </div>
                      {updates.length > 0 && (
                        <p className="text-sm">{updates.join(' · ')}</p>
                      )}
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
