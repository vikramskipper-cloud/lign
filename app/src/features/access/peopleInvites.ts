import { queueInvitationEmail } from '@/lib/queueInvitationEmail'
import { peopleRpc } from './peopleQueries'
import type { PeopleData, PeopleInvite, Person } from './peopleModel'
import type { ProjectRole } from './queries'
export interface PreparedInvite {
  email: string
  token: string | null
  scope: 'organization' | 'workspace' | 'external'
  queued: boolean
  invitationId: string | null
}
interface InviteResult {
  out_invitation_id: string | null
  out_token: string | null
  out_stakeholder_id?: string
}
export async function prepareInvite(
  scope: PreparedInvite['scope'],
  org: string,
  workspace: string,
  email: string,
  role: string,
  projectId?: string,
  person?: Person,
  message?: string,
): Promise<PreparedInvite> {
  const previous = person?.projects.find(
    (p) => p.projectId === projectId && p.source === 'external',
  )
  const name =
    scope === 'organization'
      ? 'invite_org_member'
      : scope === 'workspace'
        ? 'invite_workspace_member'
        : 'invite_project_participant'
  const args =
    scope === 'organization'
      ? {
          p_organization_id: org,
          p_email: email,
          p_role: role,
          p_expires_in_days: 14,
        }
      : scope === 'workspace'
        ? {
            p_workspace_id: workspace,
            p_email: email,
            p_role: role,
            p_expires_in_days: 14,
          }
        : {
            p_workspace_id: workspace,
            p_email: email,
            p_project_id: projectId,
            p_role: role,
            p_display_name:
              person?.name !== person?.email ? person?.name : null,
            p_professional_label: previous?.professionalLabel ?? '',
            p_can_submit: role === 'reviewer' && Boolean(previous?.canSubmit),
          }
  const data = await peopleRpc<InviteResult[] | InviteResult>(name, args),
    row = Array.isArray(data) ? data[0] : data
  return {
    email,
    token: row.out_token,
    scope,
    invitationId: row.out_invitation_id,
    queued: await queueInvitationEmail(row.out_token, message),
  }
}
export async function revokePeopleInvite(invite: PeopleInvite) {
  await peopleRpc(
    invite.scope === 'organization'
      ? 'revoke_org_invitation'
      : 'revoke_invitation',
    { p_invitation_id: invite.id },
  )
}
/** Reissue through existing RPCs. The caller confirms link rotation and retains retry state. */
export async function reissuePeopleInvite(
  invite: PeopleInvite,
  org: string,
  data: PeopleData,
) {
  if (invite.scope !== 'external')
    return prepareInvite(
      invite.scope,
      org,
      invite.workspaceId ?? '',
      invite.email,
      invite.role,
    )
  const person = data.people.find((p) => p.email === invite.email),
    target = person?.projects.find(
      (p) => p.workspaceId === invite.workspaceId && p.source === 'external',
    )
  if (!target)
    throw new Error(
      'Choose a project in Invite people to create a replacement invitation.',
    )
  // Do not reset professional labels or submission access while rotating an activation link.
  const result = await peopleRpc<InviteResult[]>('invite_stakeholder', {
      p_workspace_id: invite.workspaceId,
      p_email: invite.email,
      p_project_id: target.projectId,
      p_role: target.role,
      p_display_name: null,
      p_expires_in_days: 14,
    }),
    row = result[0]
  return {
    email: invite.email,
    token: row.out_token,
    scope: 'external' as const,
    invitationId: row.out_invitation_id,
    queued: await queueInvitationEmail(row.out_token),
  }
}
export async function addPersonToProject(
  person: Person,
  projectId: string,
  role: ProjectRole,
  data: PeopleData,
) {
  const project = data.projects.find((p) => p.id === projectId)
  if (!project) throw new Error('Project unavailable.')
  if (
    person.externalIds.length &&
    !person.orgMemberId &&
    !person.workspaces.length
  )
    return prepareInvite(
      'external',
      '',
      project.workspaceId,
      person.email,
      role,
      projectId,
      person,
    )
  let member = person.workspaces.find(
    (w) => w.workspaceId === project.workspaceId,
  )?.id
  if (!member && person.orgMemberId && person.userId)
    member = await peopleRpc<string>('assign_workspace_architect', {
      p_workspace_id: project.workspaceId,
      p_user_id: person.userId,
      p_role: 'member',
    })
  if (!member)
    throw new Error(
      'Add this person to the workspace before assigning project access.',
    )
  await peopleRpc('add_project_participant', {
    p_project_id: projectId,
    p_workspace_member_id: member,
    p_stakeholder_id: null,
    p_role: role,
  })
  return null
}
export function invitationLink(result: PreparedInvite) {
  return result.token
    ? `${window.location.origin}/${result.scope === 'organization' ? 'org-invite' : 'invite'}/${result.token}`
    : null
}
