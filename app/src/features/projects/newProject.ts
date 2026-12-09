import type { ClientDetails } from './ClientDetailsFields'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { qk } from '@/lib/queryKeys'
import { newBriefDocument } from '@/features/briefs/model'
import { queueInvitationEmails } from '@/lib/queueInvitationEmail'

/**
 * Write + read layer for the New project dialog.
 *
 * One RPC does the whole creation. The alternative — create_project, then
 * add_project_participant, then invite_stakeholder per client, from the
 * browser — cannot be made atomic: any failure after the first call leaves a
 * project with no lead, or a lead with no invited client, and no way to tell
 * which. create_project_full() does all of it in a single transaction.
 */

export interface CreatedInvite {
  email: string
  /** 'member' resolved to an existing workspace member; 'stakeholder' is external. */
  kind: 'member' | 'stakeholder'
  state?: 'created' | 'pending' | 'active'
  displayName?: string | null
  /** Present for stakeholders only. Shown ONCE — only its sha256 is stored. */
  token?: string | null
  expiresAt?: string | null
}

export interface CreateProjectResult {
  projectId: string
  slug: string
  code: string | null
  invites: CreatedInvite[]
  queuedInviteCount: number
}

export interface CreateProjectInput extends ClientDetails {
  name: string
  code: string | null
  description: string | null
  /** workspace_members.id of the lead. Null means the caller. */
  leadMemberId: string | null
  clientEmails: string[]
}

/** Raised when the server rejects the code. Carries the colliding project. */
export class CodeTakenError extends Error {
  constructor(public readonly conflictName: string | null) {
    super('PROJECT_CODE_TAKEN')
    this.name = 'CodeTakenError'
  }
}

/** Raised when the caller lacks workspace.manage. */
export class PermissionError extends Error {
  constructor() {
    super('forbidden')
    this.name = 'PermissionError'
  }
}

export function useCreateProject(workspaceId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (
      input: CreateProjectInput,
    ): Promise<CreateProjectResult> => {
      const { data, error } = await supabase.rpc('create_project_with_client', {
        p_workspace_id: workspaceId,
        p_name: input.name,
        p_code: input.code,
        p_description: input.description,
        p_lead_member_id: input.leadMemberId,
        p_client_emails: input.clientEmails,
        p_client_company: input.clientCompany,
        p_client_contact_name: input.clientContactName,
        p_client_email: input.clientEmail,
        p_client_phone: input.clientPhone,
      })
      if (error) {
        // The server distinguishes these two by errcode. Everything else is
        // surfaced as an unknown failure rather than as a raw database string.
        if (
          error.code === '23505' &&
          (error.message?.includes('PROJECT_CODE_TAKEN') ||
            error.message?.includes('projects_workspace_code_active_key'))
        ) {
          throw new CodeTakenError(
            error.message?.includes('PROJECT_CODE_TAKEN')
              ? (error.details ?? null)
              : null,
          )
        }
        if (error.code === '42501') throw new PermissionError()
        throw error
      }
      const row = (Array.isArray(data) ? data[0] : data) as {
        out_project_id: string
        out_slug: string
        out_code: string | null
        out_invites: CreatedInvite[] | null
      }
      const invites = row.out_invites ?? []
      // Post-commit, per APP 023 and the APP 014 brief. Queued one by one so
      // a single bad address cannot stop the rest.
      const queuedInviteCount = await queueInvitationEmails(
        invites.map((i) => i.token),
      )
      return {
        projectId: row.out_project_id,
        slug: row.out_slug,
        code: row.out_code,
        invites,
        queuedInviteCount,
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.projects(workspaceId) })
      qc.invalidateQueries({ queryKey: ['project-portfolio'] })
      qc.invalidateQueries({ queryKey: ['home'] })
      qc.invalidateQueries({ queryKey: ['studio-overview'] })
      qc.invalidateQueries({ queryKey: ['overview-hub'] })
    },
  })
}

/** Initialize a new draft using the same document and version guard as the Brief editor. */
export async function initializeProjectBrief(projectId: string, discipline: string, document = newBriefDocument([discipline])) {
  const { error } = await supabase.rpc('save_project_brief_with_approvers', {
    p_project_id: projectId,
    p_document: document,
    p_expected_version: 0,
    p_approver_ids: [],
  })
  if (error?.code === 'PT409') return false
  if (error) throw error
  return true
}

/**
 * Availability probe for the code field, on blur.
 *
 * Advisory only. The database unique index is authoritative, including
 * concurrent creates and edits.
 */
export function useCodeAvailability(workspaceId: string, code: string) {
  const probe = code.trim().toUpperCase()
  return useQuery({
    queryKey: ['project-code', workspaceId, probe],
    enabled: Boolean(workspaceId) && probe.length > 0,
    staleTime: 30_000,
    retry: false,
    queryFn: async (): Promise<{
      available: boolean
      conflictName: string | null
    }> => {
      const { data, error } = await supabase.rpc('check_project_code', {
        p_workspace_id: workspaceId,
        p_code: probe,
      })
      if (error) throw error
      const row = (Array.isArray(data) ? data[0] : data) as {
        out_available: boolean
        out_conflict_name: string | null
      }
      return {
        available: row.out_available,
        conflictName: row.out_conflict_name,
      }
    },
  })
}

/** Active members of the workspace, for the lead picker. */
export function useWorkspaceMemberOptions(workspaceId: string | undefined) {
  return useQuery({
    queryKey: ['workspace-member-options', workspaceId ?? ''],
    enabled: Boolean(workspaceId),
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('workspace_members')
        .select(
          'id, user_id, role, profile:profiles!workspace_members_user_id_fkey(display_name, email, avatar_url)',
        )
        .eq('workspace_id', workspaceId as string)
        .eq('status', 'active')
      if (error) throw error
      type Raw = {
        id: string
        user_id: string
        role: string
        profile: { display_name: string | null; email: string; avatar_url: string | null } | null
      }
      return ((data ?? []) as unknown as Raw[])
        .map((m) => ({
          memberId: m.id,
          userId: m.user_id,
          name: m.profile?.display_name?.trim() || m.profile?.email || 'Unknown',
          email: (m.profile?.email ?? '').toLowerCase(),
          role: m.role,
          avatarUrl: m.profile?.avatar_url,
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    },
  })
}

/** Short initialism; directional place names such as Northgate read as North Gate. */
export function deriveCode(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(north|south|east|west)(?=[a-z])/gi, '$1 ')
    .split(/[\s\-_/]+/)
    .map((w) => w.replace(/[^a-z]/gi, ''))
    .filter(Boolean)
  if (!name.trim()) return ''
  if (!words.length) return 'PRJ'
  const letters =
    words.length === 1
      ? words[0].slice(0, 3)
      : words
          .slice(0, 4)
          .map((w) => w[0])
          .join('')
  return letters.toUpperCase().padEnd(2, letters[0].toUpperCase())
}

/** Advisory allocation using the existing workspace-scoped uniqueness RPC. */
export async function availableProjectCode(
  workspaceId: string,
  requested: string,
  signal?: AbortSignal,
) {
  let code = requested
  for (let attempt = 0; attempt < 200; attempt++) {
    let call = supabase.rpc('check_project_code', {
      p_workspace_id: workspaceId,
      p_code: code,
    })
    if (signal) call = call.abortSignal(signal)
    const { data, error } = await call
    if (error) throw error
    const row = Array.isArray(data) ? data[0] : data
    if (row?.out_available) return { requested, code }
    code = suggestCode(code)
  }
  throw new Error(
    'Choose a different project code; this prefix is already heavily used.',
  )
}
export function useSuggestedProjectCode(
  workspaceId: string,
  requested: string,
) {
  return useQuery({
    queryKey: ['project-code-suggestion', workspaceId, requested],
    enabled: Boolean(workspaceId && CODE_RE.test(requested)),
    staleTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      availableProjectCode(workspaceId, requested, signal),
  })
}

export const CODE_RE = /^[A-Z0-9][A-Z0-9-]{0,15}$/
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** "NGF" taken -> "NGF2"; "NGF2" taken -> "NGF3". */
export function suggestCode(code: string): string {
  const m = code.match(/^(.*?)(\d+)$/)
  const suffix = m ? String(Number(m[2]) + 1) : '2'
  return `${(m ? m[1] : code).slice(0, 16 - suffix.length)}${suffix}`
}
