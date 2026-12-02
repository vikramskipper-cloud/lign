import { Link, useLocation } from 'react-router'
import { useProjectPage } from '@/features/projects/projectPageContext'
import { briefUrl, requirementsUrl } from './model'
import { useSpaceRequirements } from './queries'
import './requirements.css'
export function BriefNavigation() {
  const { project, caps } = useProjectPage(),
    location = useLocation(),
    canView = Boolean(caps['requirement.view']),
    query = useSpaceRequirements(project.id, 'all', canView)
  const requirements = location.pathname.endsWith('/requirements'),
    count = query.data?.filter((r) =>
      ['active', 'draft'].includes(r.status),
    ).length
  return (
    <nav className="brief-view-navigation" aria-label="Brief views">
      <div>
        <Link
          to={briefUrl(project.id)}
          aria-current={!requirements ? 'page' : undefined}
        >
          Brief
        </Link>
        {canView && (
          <Link
            to={requirementsUrl(project.id)}
            aria-current={requirements ? 'page' : undefined}
          >
            Requirements <span>{count ?? '…'}</span>
          </Link>
        )}
      </div>
    </nav>
  )
}
