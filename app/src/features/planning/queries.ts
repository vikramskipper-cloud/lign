import type { PlannedDeliverable } from '@/features/design-plan/model'
import { ReferenceActivity } from './ReferenceActivity'
import { useRef, useContext } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { humanizeError } from '@/features/shared/errors'
export interface PlanningFile {
  bucket?: string
  id: string
  path: string
  name: string
  mime: string
  size: number
}
export interface ReferenceCard {
  id: string
  title: string
  description: string
  url: string | null
  boardId: string
  boardTitle: string
  areaId: string | null
  areaPath: string | null
  authorId: string
  authorName: string
  editVersion: number
  selected: boolean
  file: PlanningFile | null
  preferences: {
    userId: string
    name: string
    choice: 'shortlisted' | 'liked' | 'rejected'
    note: string
    at: string
    isInternal?: boolean
  }[]
  commentCount: number
  canEdit?: boolean
}
export interface ReferenceBoard {
  id: string
  title: string
  kind: 'moodboard' | 'references' | 'template'
  description: string
  area_id: string | null
  areaPath: string | null
  edit_version: number
  cardCount: number
  shared_at?: string | null
  is_client_input?: boolean
  selectedCount?: number
}
export interface ProposalDocument {
  deliverables?: PlannedDeliverable[]
  title: string
  summary: string
  scope: string
  studioFee?: { amount: string | number; currency: string; milestones?: string }
  budget: string
  timing: string
  assumptions: string
  sections: {
    id: string
    title: string
    concept: string
    materials: string
    areaId: string | null
    areaSnapshot?: { id: string; path: string; kind: string } | null
  }[]
  referenceIds: string[]
  requirementIds: string[]
}
export const emptyProposal = (): ProposalDocument => ({
  deliverables: [],
  title: 'Design proposal',
  summary: '',
  scope: '',
  budget: '',
  timing: '',
  assumptions: '',
  sections: [],
  referenceIds: [],
  requirementIds: [],
})
export interface ProposalData {
  briefReady: boolean
  designReady: boolean
  canPrepare: boolean
  canManage: boolean
  canReview?: boolean
  canRespond: boolean
  working: {
    id: string
    document: ProposalDocument
    brief_revision_id: string
    respondent_id: string | null
    edit_version: number
    status: 'draft' | 'submitted' | 'awaiting_acceptance' | 'accepted'
    revision_number: number
  } | null
  status: string | null
  currentRevisionId: string | null
  agreedBriefs: { id: string; number: number; at: string; partial?: boolean }[]
  approvers: { id: string; name: string }[]
  files: PlanningFile[]
  revisions: {
    id: string
    number: number
    createdAt: string
    reviewedBy: string
    reviewNote: string
    decision: {
      decision: 'accepted' | 'changes_requested'
      note: string
      name: string
      created_at: string
    } | null
  }[]
}
export interface ProposalRevision {
  id: string
  number: number
  document: ProposalDocument
  review_note: string
  snapshot: {
    partialBriefScope?: {enabled:boolean;itemIds:string[];requirementIds:string[];excludedCount:number}
    brief: {
      number: number
      document: import('@/features/briefs/model').BriefDocument
      attachments: import('@/features/briefs/queries').BriefFile[]
    }
    references: ReferenceCard[]
    requirements: {
      id: string
      code: string
      title: string
      description: string | null
      areas: { id: string; path: string }[]
    }[]
    files: PlanningFile[]
  }
}
export async function planningRpc<T>(
  rpc: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await supabase.rpc(rpc, args)
  if (error) throw error
  return data as T
}
export function useReferenceBoards(projectId: string, enabled = true) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['reference-boards', user?.id, projectId],
    enabled: Boolean(user && projectId && enabled),
    refetchInterval: 30000,
    queryFn: () =>
      planningRpc<{
        canManage: boolean
        canContribute: boolean
        isTeam?: boolean
        boards: ReferenceBoard[]
      }>('get_reference_boards', { p_project_id: projectId }),
  })
}
export function useProposal(projectId: string) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['project-proposal', user?.id, projectId],
    enabled: Boolean(user && projectId),
    refetchInterval: 15000,
    queryFn: () =>
      planningRpc<ProposalData>('get_project_proposal', {
        p_project_id: projectId,
      }),
  })
}
export function usePlanningAction(projectId: string) {
  const activity = useContext(ReferenceActivity)
  const qc = useQueryClient(),
    flight = useRef(false)
  const mutation = useMutation({
    mutationFn: ({
      rpc,
      args,
    }: {
      rpc: string
      args: Record<string, unknown>
    }) => planningRpc<unknown>(rpc, args),
    onSuccess: async (_, input) => {
      const jobs = [
        'partial-design-scopes',
        'brief-item-agreements',
        'brief-readiness',
        'brief-feedback',
        'reference-direction',
        'reference-boards',
        'reference-board',
        'reference-comments',
        'project-proposal',
        'proposal-revision',
        'proposal-sources',
      ].map((key) => qc.invalidateQueries({ queryKey: [key] }))
      if (input.rpc.includes('project_proposal'))
        jobs.push(
          qc.invalidateQueries({ queryKey: ['project-setup'] }),
          qc.invalidateQueries({ queryKey: ['crm'] }),
          qc.invalidateQueries({ queryKey: ['project-design-plan', projectId] }),
          qc.invalidateQueries({ queryKey: ['project-milestones'] }),
          qc.invalidateQueries({
            queryKey: ['project', projectId, 'capabilities'],
          }),
        )
      await Promise.all(jobs)
    },
  })
  return {
    busy: mutation.isPending,
    error: mutation.error ? humanizeError(mutation.error) : '',
    clearError: mutation.reset,
    run: async <T>(
      rpc: string,
      args: Record<string, unknown>,
    ): Promise<{ ok: true; data: T } | { ok: false }> => {
      if (flight.current) return { ok: false }
      flight.current = true
      activity(1)
      try {
        return {
          ok: true,
          data: (await mutation.mutateAsync({ rpc, args })) as T,
        }
      } catch {
        return { ok: false }
      } finally {
        flight.current = false
        activity(-1)
      }
    },
  }
}
export async function uploadPlanning(
  file: File,
  entity: { referenceId?: string; proposalId?: string },
  version: number,
) {
  const mime =
    file.type ||
    (
      {
        txt: 'text/plain',
        pdf: 'application/pdf',
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        webp: 'image/webp',
      } as Record<string, string>
    )[file.name.split('.').at(-1)?.toLowerCase() ?? ''] ||
    'application/octet-stream'
  const reserved = await planningRpc<{ id: string; path: string }>(
    'reserve_planning_upload',
    {
      p_name: file.name,
      p_mime: mime,
      p_size: file.size,
      p_reference_id: entity.referenceId ?? null,
      p_proposal_id: entity.proposalId ?? null,
      p_expected_version: version,
    },
  )
  try {
    const result = await supabase.storage
      .from('project-planning')
      .upload(reserved.path, file, { contentType: mime, upsert: false })
    if (result.error) throw result.error
    return await planningRpc<{ id: string; version?: number }>(
      'finalize_planning_upload',
      { p_file_id: reserved.id },
    )
  } catch (error) {
    await supabase.storage.from('project-planning').remove([reserved.path])
    throw error
  }
}
export const planningFileAccept = '.png,.jpg,.jpeg,.webp,.pdf,.txt,.docx,.xlsx'
export const panel =
  'space-y-3 rounded-xl border border-[var(--line)] bg-[var(--white)] p-5'
export const help = 'text-xs leading-relaxed text-[var(--muted)]'
