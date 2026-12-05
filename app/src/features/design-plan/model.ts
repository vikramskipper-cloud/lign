export type DesignSignoff = 'client' | 'internal' | 'consultant'

export const designSignoffLabels: Record<DesignSignoff, string> = {
  client: 'Client sign-off',
  internal: 'Internal sign-off',
  consultant: 'Consultant sign-off',
}

export interface PlannedDeliverable {
  id: string
  title: string
  description: string
  signoff: DesignSignoff
  areaIds: string[]
  requirementIds: string[]
  spaces?: { id: string; path: string }[]
  requirements?: { id: string; title: string; code: string }[]
}

export const newDeliverable = (): PlannedDeliverable => ({
  id: crypto.randomUUID(),
  title: '',
  description: '',
  signoff: 'client',
  areaIds: [],
  requirementIds: [],
})

export type DeliverableStatus =
  | 'not_added'
  | 'in_design'
  | 'internal_review'
  | 'consultant_review'
  | 'ready'
  | 'waiting'
  | 'changes_requested'
  | 'signed_off'
  | 'blocked'
  | 'removed'

export const deliverableStatusLabels: Record<DeliverableStatus, string> = {
  not_added: 'Not added',
  in_design: 'In design',
  internal_review: 'Internal review',
  consultant_review: 'Consultant review',
  ready: 'Ready for client sign-off',
  waiting: 'Waiting for client sign-off',
  changes_requested: 'Changes requested',
  signed_off: 'Signed off',
  blocked: 'Blocked',
  removed: 'Removed by agreed change',
}

export type WorkProgress = 'planned' | 'in_progress' | 'blocked'

export interface DrawingRef {
  assetId: string
  name: string
  versionId: string | null
  sequence: number | null
}

export interface DeliverableRow {
  id: string
  scope: PlannedDeliverable
  status: DeliverableStatus
  designs: DrawingRef[]
  removedAt: string | null
  ownerId: string | null
  owner: string | null
  dueOn: string | null
  progress: WorkProgress | null
  blockedReason: string | null
  version: number | null
}

export interface SignoffPackage {
  id: string
  title: string
  sentAt: string
  state: 'waiting' | 'approved' | 'rejected' | 'cancelled' | 'outdated'
  approver: string
  note: string | null
  rows: { id: string; title: string; drawings: DrawingRef[] }[]
  canRespond: boolean
}

export interface DesignPlan {
  agreed: boolean
  team: boolean
  canEdit: boolean
  canSend: boolean
  canCancel: boolean
  rows: DeliverableRow[]
  packages: SignoffPackage[]
  people: {
    id: string
    name: string
    role: 'lead' | 'contributor' | 'approver'
  }[]
}

export function designPlanTally(rows: Pick<DeliverableRow, 'status'>[]) {
  const active = rows.filter((row) => row.status !== 'removed')
  return {
    total: active.length,
    signedOff: active.filter((row) => row.status === 'signed_off').length,
    missing: active.filter((row) => row.status === 'not_added').length,
    waiting: active.filter((row) => row.status === 'waiting').length,
    inProgress: active.filter(
      (row) => !['signed_off', 'not_added', 'waiting'].includes(row.status),
    ).length,
  }
}
