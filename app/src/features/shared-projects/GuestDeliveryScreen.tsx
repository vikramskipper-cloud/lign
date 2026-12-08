import '@/features/organization/navigation.css'
import { Link, useParams } from 'react-router'
import { SharedDelivery } from '@/features/releases/ProjectDeliveryScreen'
import { useSharedProjects } from './queries'
import { studioLogo, useProjectStudioBrand } from '@/features/organization/preferences'

export function Component() {
  const { projectId } = useParams()
  const projects = useSharedProjects()
  const project = projects.data?.find((row) => row.project_id === projectId)
  const brand = useProjectStudioBrand(project?.project_id)
  const logo = studioLogo(brand.data?.logoPath)
  return (
    <div className="management-page">
      <header className="management-heading">
        <div>
          <Link
            className="auth-link inline-flex min-h-10 items-center"
            to="/shared-projects"
          >
            ← Shared projects
          </Link>
          <h1>{project?.project_name ?? 'Delivery'}</h1>
          {project && <p className="project-studio-name">{logo && <img className="project-studio-logo" src={logo} alt="" width={40} height={40} />}{project.organization_name}</p>}
        </div>
      </header>
      {projects.isPending ? (
        <p role="status">Loading delivery…</p>
      ) : projects.isError ? (
        <button
          className="management-button"
          onClick={() => void projects.refetch()}
        >
          Retry loading delivery
        </button>
      ) : project ? (
        <SharedDelivery projectId={project.project_id} embedded />
      ) : (
        <p>No final packages have been shared with you for this project.</p>
      )}
    </div>
  )
}
