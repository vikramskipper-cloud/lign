import type { OrgRole } from '@/shell/orgQueries'
import type { ProjectRole, WorkspaceRole } from './queries'
export const studioLabels: Record<OrgRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
}
export const projectLabels: Record<ProjectRole, string> = {
  lead: 'Lead',
  contributor: 'Contributor',
  reviewer: 'Reviewer',
  approver: 'Approver',
  observer: 'Observer',
}
export const workspaceLabels: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
}
export type PeopleTab = 'team' | 'external' | 'invited'
export interface PeopleProject {
  id: string
  name: string
  workspaceId: string
  clientEmail: string | null
  clientCompany: string | null
}
export interface WorkspaceMembership {
  id: string
  workspaceId: string
  role: WorkspaceRole
}
export interface PersonProject {
  id: string
  projectId: string
  workspaceId: string
  role: ProjectRole
  sourceId: string
  source: 'internal' | 'external'
  professionalLabel: string
  canSubmit: boolean
}
export interface Person {
  id: string
  userId: string | null
  name: string
  email: string
  orgMemberId: string | null
  studioRole: OrgRole | null
  workspaces: WorkspaceMembership[]
  externalIds: { id: string; workspaceId: string; status: string }[]
  projects: PersonProject[]
  company: string | null
}
export interface PeopleInvite {
  id: string
  email: string
  scope: 'organization' | 'workspace' | 'external'
  workspaceId: string | null
  role: string
  invitedBy: string | null
  createdAt: string
  expiresAt: string
}
export interface PeopleData {
  people: Person[]
  projects: PeopleProject[]
  invitations: PeopleInvite[]
  workspaces: { id: string; name: string; status: string }[]
}
export function personProjects(person: Person, projects: PeopleProject[]) {
  const studioAdmin =
    person.studioRole === 'owner' || person.studioRole === 'admin'
  return projects.flatMap((project) => {
    const explicit = person.projects.find((p) => p.projectId === project.id),
      ws = person.workspaces.find((w) => w.workspaceId === project.workspaceId)
    const inherited =
      studioAdmin || ws?.role === 'owner' || ws?.role === 'admin'
    return explicit || inherited
      ? [
          {
            ...project,
            access: explicit ?? null,
            inherited: inherited
              ? studioAdmin
                ? studioLabels[person.studioRole!]
                : workspaceLabels[ws!.role]
              : null,
          },
        ]
      : []
  })
}
export function isTeam(person: Person) {
  return Boolean(person.orgMemberId || person.workspaces.length)
}
export function matchesPerson(
  person: Person,
  search: string,
  workspace: string,
  data: PeopleData,
) {
  const projects = personProjects(person, data.projects).filter(
    (p) => !workspace || p.workspaceId === workspace,
  )
  if (
    workspace &&
    !person.workspaces.some((w) => w.workspaceId === workspace) &&
    !person.externalIds.some((s) => s.workspaceId === workspace) &&
    !projects.some((p) => p.workspaceId === workspace)
  )
    return false
  return [
    person.name,
    person.email,
    person.company ?? '',
    ...projects.map((p) => p.name),
  ]
    .join(' ')
    .toLowerCase()
    .includes(search.trim().toLowerCase())
}
export function sortTeam(a: Person, b: Person) {
  const rank = { owner: 0, admin: 1, member: 2 }
  return (
    (a.studioRole ? rank[a.studioRole] : 2) -
      (b.studioRole ? rank[b.studioRole] : 2) || a.name.localeCompare(b.name)
  )
}

export function studioRoleAccess(person: Person, data: PeopleData, admin: boolean, owner: boolean, userId: string) {
  const self = person.userId === userId
  const lastOwner = person.studioRole === 'owner' &&
    data.people.filter((p) => p.studioRole === 'owner').length <= 1
  const canEdit = admin && !self && !lastOwner && (person.studioRole !== 'owner' || owner)
  return { self, lastOwner, canEdit }
}

export function assignableProjects(person: Person, data: PeopleData, permissions: { projects: Record<string, boolean>; workspaces: Record<string, boolean> }) {
  const external = !person.orgMemberId && !person.workspaces.length
  return data.projects.filter((project) =>
    permissions.projects[project.id] &&
    !person.projects.some((assignment) => assignment.projectId === project.id) &&
    (external ||
      person.workspaces.some((membership) => membership.workspaceId === project.workspaceId) ||
      (person.orgMemberId && permissions.workspaces[project.workspaceId])),
  )
}

export function hasPersonName(person: Pick<Person, 'name' | 'email'>) {
  return Boolean(person.name.trim() && person.name.trim().toLowerCase() !== person.email.toLowerCase())
}

export function personRemovalAccess(person: Person, data: PeopleData, admin: boolean, owner: boolean, userId: string, workspacePermissions: Record<string, boolean>) {
  const { self, lastOwner } = studioRoleAccess(person, data, admin, owner, userId)
  const lastWorkspaceOwner = !person.orgMemberId && person.workspaces.some((workspace) =>
    workspace.role === 'owner' && !data.people.some((other) =>
      other.id !== person.id && other.workspaces.some((membership) =>
        membership.workspaceId === workspace.workspaceId && membership.role === 'owner',
      ),
    ),
  )
  const scopes = [...person.workspaces, ...person.externalIds]
  const removable = !self && !lastOwner && !lastWorkspaceOwner && (
    person.orgMemberId
      ? admin && (person.studioRole !== 'owner' || owner)
      : scopes.length > 0 && scopes.every(({ workspaceId }) => workspacePermissions[workspaceId])
  )
  return { lastWorkspaceOwner, removable }
}

export function personAvatarTone(email: string) {
  let hash = 0
  for (const letter of email) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0
  return ['sage', 'sand', 'blue', 'rose'][hash % 4]
}
