import {useParams,useSearchParams} from 'react-router'
import {useRouteWorkspaceId} from './useRouteWorkspaceId'
import {useMyOrganizations} from './orgQueries'
import {useWorkspaces} from './queries'
import {useActiveWorkspaceId} from './useActiveWorkspace'
/** Presentation scope only. Existing workspace-scoped feeds remain unchanged. */
export function useNavigationContext(){
 const {org_id}=useParams(),ws_id=useRouteWorkspaceId(),[params]=useSearchParams(),orgs=useMyOrganizations(),workspaces=useWorkspaces(),active=useActiveWorkspaceId(),all=workspaces.data??[],memberships=orgs.data??[]
 const filtered=params.get('workspace')??params.get('ws'),current=all.find(w=>w.id===(ws_id??(all.some(w=>w.id===filtered)?filtered:undefined)??active.workspaceId)),known=(id:string|undefined|null)=>Boolean(id&&(memberships.some(o=>o.id===id)||all.some(w=>w.organization_id===id)))
 const requested=params.get('org'),currentOrg=current?.organization_id
 const defaultOrg=memberships.some(o=>o.id===currentOrg)?currentOrg:memberships[0]?.id??currentOrg
 const organizationId=org_id??(ws_id?current?.organization_id:undefined)??(known(requested)?requested!:undefined)??defaultOrg
 const organization=memberships.find(o=>o.id===organizationId),workspace=current?.organization_id===organizationId?current:all.find(w=>w.organization_id===organizationId)
 const sharedWorkspace=all.find(w=>w.organization_id===organizationId)
 return {organizationId,organizationName:organization?.name??(sharedWorkspace?'Shared · '+sharedWorkspace.name:'Your work'),isMember:Boolean(organization),isOwner:organization?.role==='owner',isAdmin:organization?.role==='owner'||organization?.role==='admin',workspaceId:ws_id??workspace?.id,workspaceName:workspace?.name,workspaces:all,organizations:memberships,isLoading:orgs.isLoading||workspaces.isLoading,isError:orgs.isError||workspaces.isError,refresh:()=>Promise.all([orgs.refetch(),workspaces.refetch()])}
}
