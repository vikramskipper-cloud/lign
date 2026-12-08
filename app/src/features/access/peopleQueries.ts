import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { invalidateAccess } from '@/features/shared/invalidate'
import type { WorkspaceRow } from '@/shell/queries'
import type { OrgRole } from '@/shell/orgQueries'
import type { ProjectRole, WorkspaceRole } from './queries'
import type { PeopleData, Person, PeopleInvite } from './peopleModel'
interface Profile {
  id: string
  display_name: string
  email: string
}
interface OrgRow {
  id: string
  user_id: string
  role: OrgRole
  profile: Profile | null
}
interface MemberRow {
  id: string
  workspace_id: string
  user_id: string
  role: WorkspaceRole
  profile: Profile | null
}
interface ExternalRow {
  id: string
  workspace_id: string
  user_id: string | null
  email: string
  display_name: string | null
  status: string
}
interface ProjectRow {
  id: string
  workspace_id: string
  name: string
  client_email: string | null
  client_company: string | null
}
interface ParticipantRow {
  id: string
  project_id: string
  workspace_id: string
  workspace_member_id: string | null
  stakeholder_id: string | null
  role: ProjectRole
  professional_label: string
  can_submit_deliverables: boolean
}
interface InviteRow {
  id: string
  email: string
  workspace_id?: string
  kind?: string
  role: string
  created_at: string
  expires_at: string
  inviter: { display_name: string } | null
}
async function readAll<T>(
  read: (
    start: number,
    end: number,
  ) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = []
  for (let offset = 0; ; offset += 1000) {
    const result = await read(offset, offset + 999)
    if (result.error) throw result.error
    const page = (result.data ?? []) as T[]
    rows.push(...page)
    if (page.length < 1000) return rows
  }
}
export function usePeopleDirectory(
  org: string,
  workspaces: WorkspaceRow[],
  enabled: boolean,
) {
  const { user } = useSession(),
    ids = workspaces
      .filter((w) => w.organization_id === org && w.status === 'active')
      .map((w) => w.id)
      .sort()
  return useQuery({
    queryKey: ['people-directory', user?.id, org, ids],
    enabled: Boolean(user && org && enabled),
    refetchInterval: 30000,
    queryFn: async (): Promise<PeopleData> => {
      const now = new Date().toISOString(),
        work = ids.length ? ids : ['00000000-0000-0000-0000-000000000000']
      // SELECTs retain the existing RLS boundary, including project-lead visibility.
      const [
        orgMembers,
        members,
        externals,
        projects,
        participants,
        invitations,
        orgInvitations,
      ] = await Promise.all([
        readAll<OrgRow>((a, b) =>
          supabase
            .from('organization_members')
            .select(
              'id,user_id,role,profile:profiles!organization_members_user_id_fkey(id,display_name,email)',
            )
            .eq('organization_id', org)
            .eq('status', 'active')
            .order('id')
            .range(a, b),
        ),
        readAll<MemberRow>((a, b) =>
          supabase
            .from('workspace_members')
            .select(
              'id,workspace_id,user_id,role,profile:profiles!workspace_members_user_id_fkey(id,display_name,email)',
            )
            .in('workspace_id', work)
            .eq('status', 'active')
            .order('id')
            .range(a, b),
        ),
        readAll<ExternalRow>((a, b) =>
          supabase
            .from('stakeholders')
            .select('id,workspace_id,user_id,email,display_name,status')
            .in('workspace_id', work)
            .neq('status', 'revoked')
            .order('id')
            .range(a, b),
        ),
        readAll<ProjectRow>((a, b) =>
          supabase
            .from('project_directory')
            .select('id,name,workspace_id,client_email,client_company')
            .in('workspace_id', work)
            .is('archived_at', null)
            .neq('status', 'archived')
            .order('id')
            .range(a, b),
        ),
        readAll<ParticipantRow>((a, b) =>
          supabase
            .from('project_participants')
            .select(
              'id,project_id,workspace_id,workspace_member_id,stakeholder_id,role,professional_label,can_submit_deliverables',
            )
            .in('workspace_id', work)
            .eq('status', 'active')
            .order('id')
            .range(a, b),
        ),
        readAll<InviteRow>((a, b) =>
          supabase
            .from('invitations')
            .select(
              'id,email,workspace_id,kind,role,created_at,expires_at,inviter:profiles!invitations_invited_by_profile_id_fkey(display_name)',
            )
            .in('workspace_id', work)
            .eq('status', 'sent')
            .gt('expires_at', now)
            .order('id')
            .range(a, b),
        ),
        readAll<InviteRow>((a, b) =>
          supabase
            .from('organization_invitations')
            .select(
              'id,email,role,created_at,expires_at,inviter:profiles!organization_invitations_invited_by_profile_id_fkey(display_name)',
            )
            .eq('organization_id', org)
            .eq('status', 'sent')
            .gt('expires_at', now)
            .order('id')
            .range(a, b),
        ),
      ])
      const people = new Map<string, Person>(),
        byEmail = new Map<string, Person>()
      const person = (
        id: string,
        userId: string | null,
        email: string,
        name: string | null,
      ) => {
        const existing = people.get(id) ?? byEmail.get(email.toLowerCase())
        if (existing) {
          if (userId && !existing.userId) existing.userId = userId
          if (name?.trim() && existing.name.toLowerCase() === existing.email) existing.name = name.trim()
          return existing
        }
        const p: Person = {
          id,
          userId,
          name: name?.trim() || email,
          email: email.toLowerCase(),
          orgMemberId: null,
          studioRole: null,
          workspaces: [],
          externalIds: [],
          projects: [],
          company: null,
        }
        people.set(id, p)
        byEmail.set(p.email, p)
        return p
      }
      for (const m of orgMembers) {
        if (!m.profile) continue
        const p = person(
          m.user_id,
          m.user_id,
          m.profile.email,
          m.profile.display_name,
        )
        p.orgMemberId = m.id
        p.studioRole = m.role
      }
      const memberPeople = new Map<string, Person>(),
        externalPeople = new Map<string, Person>()
      for (const m of members) {
        if (!m.profile) continue
        const p = person(
          m.user_id,
          m.user_id,
          m.profile.email,
          m.profile.display_name,
        )
        p.workspaces.push({
          id: m.id,
          workspaceId: m.workspace_id,
          role: m.role,
        })
        memberPeople.set(m.id, p)
      }
      for (const s of externals) {
        const p = person(
          s.user_id ?? 'email:' + s.email.toLowerCase(),
          s.user_id,
          s.email,
          s.display_name,
        )
        p.externalIds.push({
          id: s.id,
          workspaceId: s.workspace_id,
          status: s.status,
        })
        externalPeople.set(s.id, p)
      }
      const projectIds = new Set(projects.map((p) => p.id))
      for (const pp of participants) {
        if (!projectIds.has(pp.project_id)) continue
        const p = pp.workspace_member_id
          ? memberPeople.get(pp.workspace_member_id)
          : externalPeople.get(pp.stakeholder_id ?? '')
        if (p)
          p.projects.push({
            id: pp.id,
            projectId: pp.project_id,
            workspaceId: pp.workspace_id,
            role: pp.role,
            sourceId: pp.workspace_member_id ?? pp.stakeholder_id!,
            source: pp.workspace_member_id ? 'internal' : 'external',
            professionalLabel: pp.professional_label,
            canSubmit: pp.can_submit_deliverables,
          })
      }
      for (const p of people.values())
        p.company =
          projects.find(
            (project) =>
              project.client_email?.toLowerCase() === p.email &&
              project.client_company,
          )?.client_company ?? null
      const invite = (
        i: InviteRow,
        scope: PeopleInvite['scope'],
      ): PeopleInvite => ({
        id: i.id,
        email: i.email.toLowerCase(),
        scope,
        workspaceId: i.workspace_id ?? null,
        role: i.role,
        createdAt: i.created_at,
        expiresAt: i.expires_at,
        invitedBy: i.inviter?.display_name ?? null,
      })
      return {
        people: [...people.values()],
        projects: projects.map((p) => ({
          id: p.id,
          name: p.name,
          workspaceId: p.workspace_id,
          clientEmail: p.client_email,
          clientCompany: p.client_company,
        })),
        workspaces: workspaces.filter((w) => ids.includes(w.id)),
        invitations: [
          ...orgInvitations.map((i) => invite(i, 'organization')),
          ...invitations.map((i) =>
            invite(i, i.kind === 'stakeholder' ? 'external' : 'workspace'),
          ),
        ],
      }
    },
  })
}
export function usePeoplePermissions(
  data: PeopleData | undefined,
  org: string,
) {
  const { user } = useSession()
  return useQuery({
    queryKey: [
      'people-permissions',
      user?.id,
      org,
      data?.projects.map((p) => p.id).sort(),
      data?.workspaces.map((w) => w.id).sort(),
    ],
    enabled: Boolean(user && data),
    staleTime: 30000,
    queryFn: async () => {
      const [projects, workspaces] = await Promise.all([
        Promise.all(
          (data?.projects ?? []).map(async (p) => {
            const r = await supabase.rpc('lign_has_capability', {
              p_project_id: p.id,
              p_workspace_id: p.workspaceId,
              p_capability_key: 'project.manage_access',
            })
            if (r.error) throw r.error
            return [p.id, Boolean(r.data)] as const
          }),
        ),
        Promise.all(
          (data?.workspaces ?? []).map(async (w) => {
            const r = await supabase.rpc('lign_has_capability', {
              p_project_id: null,
              p_workspace_id: w.id,
              p_capability_key: 'workspace.manage',
            })
            if (r.error) throw r.error
            return [w.id, Boolean(r.data)] as const
          }),
        ),
      ])
      return {
        projects: Object.fromEntries(projects),
        workspaces: Object.fromEntries(workspaces),
      }
    },
  })
}
export type PeoplePermissions = {
  projects: Record<string, boolean>
  workspaces: Record<string, boolean>
}
export function usePeopleAction() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (operation: () => Promise<unknown>) => operation(),
    onSettled: async () => {
      invalidateAccess(qc)
      await Promise.all(
        [
          'people-directory',
          'people-permissions',
          'people-activity',
          'org-members',
          'org-invitations',
          'organizations',
          'home',
          'studio-overview',
        ].map((key) => qc.invalidateQueries({ queryKey: [key] })),
      )
    },
  })
}
export async function peopleRpc<T = unknown>(
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const r = await supabase.rpc(name, args)
  if (r.error) throw r.error
  return r.data as T
}
