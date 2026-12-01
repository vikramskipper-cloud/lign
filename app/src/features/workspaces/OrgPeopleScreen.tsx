import { Navigate, useParams } from 'react-router'
export const OrgPeopleHandle = { crumb: 'People' }
export function OrgPeopleScreen() {
  const { org_id } = useParams()
  return <Navigate replace to={'/people' + (org_id ? '?org=' + org_id : '')} />
}
