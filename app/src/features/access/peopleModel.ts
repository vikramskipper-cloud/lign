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
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join('')
    .toUpperCase() || '?'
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
