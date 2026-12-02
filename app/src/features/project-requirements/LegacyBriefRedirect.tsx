import { Navigate, useLocation, useParams } from 'react-router'
import { briefUrl, requirementsUrl } from './model'
export function Component() {
  const { proj_id = '' } = useParams(),
    location = useLocation(),
    params = new URLSearchParams(location.search)
  const references = location.pathname.endsWith('/references'),
    requirements = location.pathname.includes('/requirements')
  if (references) params.set('step', 'references')
  if (requirements) params.delete('step')
  return (
    <Navigate
      replace
      to={
        (requirements ? requirementsUrl(proj_id) : briefUrl(proj_id)) +
        (params.size ? '?' + params : '') +
        location.hash
      }
    />
  )
}
