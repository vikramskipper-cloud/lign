import { Outlet, useOutletContext } from 'react-router'
import type { ProjectPageContext } from '@/features/projects/projectPageContext'
import { BriefNavigation } from './BriefNavigation'
export function Component() {
  const context = useOutletContext<ProjectPageContext>()
  return (
    <>
      <BriefNavigation />
      <Outlet context={context} />
    </>
  )
}
