import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/auth/SessionProvider'
import { supabase } from '@/lib/supabase'
import { isOpen } from './enquiryPresentation'
import { stages, type Client, type Stage } from './queries'

export type ClientProject = { id: string; name: string; workspace_id: string; status: string }
export type ClientStatus = 'active' | 'prospect' | 'past' | 'new'
export function clientStatus(projects: readonly { status: string }[], enquiries: readonly { status: Stage }[]): ClientStatus {
  if (projects.some(({ status }) => ['draft', 'active', 'on_hold'].includes(status))) return 'active'
  if (enquiries.some(({ status }) => isOpen(status))) return 'prospect'
  return projects.length || enquiries.length ? 'past' : 'new'
}
export const statusNames: Record<ClientStatus, string> = { active: 'Active', prospect: 'Prospect', past: 'Past', new: 'New' }
export const statusHints: Record<ClientStatus, string> = {
  active: 'Has a project in progress', prospect: 'Has an open enquiry', past: 'All work completed', new: 'No linked projects or enquiries',
}
export type ClientSort = 'activity' | 'name' | 'projects'

type Contact = { name: string; email: string | null; stakeholders: { created_at: string }[] }
type ClientRecord = Client & {
  created_at: string
  created_by: string | null
  crm_client_contacts: { is_primary: boolean; crm_contacts: Contact | null }[]
}
type ClientEnquiry = {
  client_id: string
  workspace_id: string | null
  status: Stage
  created_at: string
  updated_at: string
  crm_history: { event: string; created_at: string; detail: { to?: Stage } }[]
}
type ProjectSnapshot = {
  id: string
  created_at: string
  updated_at: string
  archived_from_status: string | null
  releases: { released_at: string }[]
}
type ClientActivity = { label: string; at: string }
type ProjectEvent = { project_id: string; event_type: string; occurred_at: string }
type ClientProjects = { projects: ClientProject[]; latestEvent?: ProjectEvent }

const projectEventLabels: Record<string, string> = {
  'project.created': 'created',
  'project.closed': 'completed',
  'project.reopened': 'reopened',
  'project.archived': 'archived',
  'brief.agreed': 'brief agreed',
  'proposal.accepted': 'proposal accepted',
  'approval.approved': 'design approved',
  'review.completed': 'review completed',
  'release.released': 'release issued',
  'release.published': 'release issued',
  'release.withdrawn': 'release withdrawn',
  'stakeholder.invited': 'contact invited',
  'crm.enquiry_converted': 'created from enquiry',
}

export type ClientListRow = {
  client: Client
  contacts: Contact[]
  primary?: Contact
  domain?: string
  workspaceIds: string[]
  status: ClientStatus
  work: string
  projectCount: number
  activity: ClientActivity
}

const stageLabels = Object.fromEntries(stages) as Record<Stage, string>
const nameOrder = new Intl.Collator(undefined, { sensitivity: 'base' })
const relativeShort = new Intl.RelativeTimeFormat('en', { style: 'narrow', numeric: 'always' })

export function shortActivityTime(at: string) {
  const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 1000))
  if (seconds < 60) return 'Just now'
  if (seconds < 3600) return relativeShort.format(-Math.floor(seconds / 60), 'minute')
  if (seconds < 86400) return relativeShort.format(-Math.floor(seconds / 3600), 'hour')
  return relativeShort.format(-Math.floor(seconds / 86400), 'day')
}

export function domainOf(website: string | null) {
  if (!website) return undefined
  try { return new URL(website).hostname.replace(/^www\./i, '') || undefined }
  catch { return undefined }
}

function newer(a: ClientActivity, b: ClientActivity) {
  return Date.parse(b.at) > Date.parse(a.at) ? b : a
}

function enquiryActivity(enquiry: ClientEnquiry): ClientActivity {
  const change = enquiry.crm_history[0]
  if (change?.event === 'converted') return { label: 'Enquiry converted', at: change.created_at }
  if (change?.event === 'project_removed') return { label: 'Enquiry project removed', at: change.created_at }
  if (change?.detail.to === enquiry.status) return { label: 'Enquiry moved to ' + stageLabels[enquiry.status], at: change.created_at }
  return Date.parse(enquiry.updated_at) - Date.parse(enquiry.created_at) < 1000
    ? { label: 'Enquiry added', at: enquiry.created_at }
    : { label: 'Enquiry updated', at: enquiry.updated_at }
}

function projectActivity(project: ClientProject, snapshot: ProjectSnapshot, phase?: string): ClientActivity {
  const finalDate = snapshot.releases[0]?.released_at
  if (finalDate && phase === 'Delivered' && Date.parse(snapshot.updated_at) - Date.parse(finalDate) < 1000) {
    return { label: project.name + ' delivered', at: finalDate }
  }
  if (project.status === 'closed') return { label: project.name + ' completed', at: snapshot.updated_at }
  if (project.status === 'archived') return { label: project.name + ' archived', at: snapshot.updated_at }
  if (Date.parse(snapshot.updated_at) - Date.parse(snapshot.created_at) < 1000) return { label: project.name + ' created', at: snapshot.created_at }
  return { label: project.name + ' updated', at: snapshot.updated_at }
}

function deriveClient(client: ClientRecord, projects: ClientProject[], enquiries: ClientEnquiry[],
  snapshots: Map<string, ProjectSnapshot>, phases: Map<string, string>, latestEvent?: ProjectEvent): ClientListRow {
  const contacts = client.crm_client_contacts.flatMap((entry) => entry.crm_contacts ? [entry.crm_contacts] : [])
  const primary = client.crm_client_contacts.find((entry) => entry.is_primary)?.crm_contacts ?? undefined
  const active = projects.filter(({ status }) => ['draft', 'active', 'on_hold'].includes(status))
  const open = enquiries.find((enquiry) => isOpen(enquiry.status))
  const completed = projects.filter(({ id, status }) => status === 'closed' || snapshots.get(id)?.archived_from_status === 'closed').length
  const status = clientStatus(projects, enquiries)
  const work = active.length > 1 ? active.length + ' projects in progress'
    : active.length === 1 ? active[0].name
    : open ? 'Enquiry · ' + stageLabels[open.status]
    : completed ? completed + ' completed' : '—'
  const clientActivity = Date.parse(client.updated_at) - Date.parse(client.created_at) < 1000
    ? { label: 'Client added', at: client.created_at } : { label: 'Client updated', at: client.updated_at }
  let workActivity: ClientActivity | undefined
  function include(activity: ClientActivity) { workActivity = workActivity ? newer(workActivity, activity) : activity }
  for (const enquiry of enquiries) include(enquiryActivity(enquiry))
  for (const contact of contacts) {
    const stakeholder = contact.stakeholders[0]
    if (stakeholder) include({ label: 'Contact added', at: stakeholder.created_at })
  }
  for (const project of projects) {
    const snapshot = snapshots.get(project.id)
    if (snapshot) include(projectActivity(project, snapshot, phases.get(project.id)))
  }
  const eventProject = latestEvent && projects.find((project) => project.id === latestEvent.project_id)
  if (latestEvent && eventProject) {
    const finalDate = snapshots.get(eventProject.id)?.releases[0]?.released_at
    const delivered = phases.get(eventProject.id) === 'Delivered' && finalDate &&
      Math.abs(Date.parse(latestEvent.occurred_at) - Date.parse(finalDate)) < 1000 &&
      ['release.released', 'release.published'].includes(latestEvent.event_type)
    const action = delivered ? 'delivered' : projectEventLabels[latestEvent.event_type] ?? 'updated'
    include({ label: eventProject.name + ' ' + action, at: latestEvent.occurred_at })
  }
  const workspaceIds = [...projects.map((project) => project.workspace_id), ...enquiries.map((enquiry) => enquiry.workspace_id)]
    .filter((id): id is string => Boolean(id))
  const activity = workActivity
    ? client.created_by ? newer(clientActivity, workActivity) : workActivity
    : clientActivity
  return { client, contacts, primary, domain: domainOf(client.website), workspaceIds, status, work,
    projectCount: projects.length, activity }
}

export function clientMatches(row: ClientListRow, search: string) {
  const needle = search.toLowerCase()
  return [row.client.name, row.client.website, ...row.contacts.flatMap((contact) => [contact.name, contact.email])]
    .some((text) => text?.toLowerCase().includes(needle))
}

export function orderClients(a: ClientListRow, b: ClientListRow, sort: ClientSort) {
  const name = nameOrder.compare(a.client.name, b.client.name) || a.client.id.localeCompare(b.client.id)
  if (sort === 'name') return name
  const activity = Date.parse(b.activity.at) - Date.parse(a.activity.at) || name
  return sort === 'projects' ? b.projectCount - a.projectCount || name : activity
}

const readSize = 500
async function readPages<T>(read: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>) {
  const rows: T[] = []
  for (let from = 0; ; from += readSize) {
    const { data, error } = await read(from, from + readSize - 1)
    if (error) throw error
    const page = data as T[]
    rows.push(...page)
    if (page.length < readSize) return rows
  }
}

function batches<T>(items: T[], size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size))
}

async function readClientProjects(clients: ClientRecord[], signal: AbortSignal) {
  // This existing CRM read includes associations the caller can see in CRM even when project access is restricted.
  const byClient = new Map<string, ClientProjects>()
  for (const batch of batches(clients, 8)) {
    await Promise.all(batch.map(async ({ id }) => {
      const { data, error } = await supabase.rpc('crm_related_projects', { p_client: id }).abortSignal(signal)
      if (error) throw error
      const projects = data as ClientProject[]
      let latest: ClientProjects['latestEvent']
      for (const ids of batches(projects.map((project) => project.id), 100)) {
        const { data: event, error: eventError } = await supabase.from('activity_events')
          .select('project_id,event_type,occurred_at').in('project_id', ids)
          .order('occurred_at', { ascending: false }).order('id', { ascending: false }).limit(1).abortSignal(signal).maybeSingle()
        if (eventError) throw eventError
        if (event && (!latest || Date.parse(event.occurred_at) > Date.parse(latest.occurred_at))) latest = event
      }
      byClient.set(id, { projects, latestEvent: latest })
    }))
  }
  return byClient
}

export async function readClientProjectSnapshots(projectIds: string[], signal: AbortSignal) {
  const snapshots = new Map<string, ProjectSnapshot>()
  for (const ids of batches(projectIds, 100)) {
    const { data, error } = await supabase.from('projects')
      .select('id,created_at,updated_at,archived_from_status,releases(released_at)')
      .in('id', ids).eq('releases.release_type', 'final').in('releases.status', ['released', 'superseded']).not('releases.released_at', 'is', null)
      .order('released_at', { referencedTable: 'releases', ascending: false }).limit(1, { referencedTable: 'releases' }).abortSignal(signal)
    if (error) throw error
    for (const item of data as ProjectSnapshot[]) snapshots.set(item.id, item)
  }
  return snapshots
}

async function readProjectDisplay(org: string, projectIds: string[], signal: AbortSignal) {
  const snapshots = await readClientProjectSnapshots(projectIds, signal)
  const phases = new Map<string, string>()
  const released = Array.from(snapshots.values()).filter((item) => item.releases.length).map((item) => item.id)
  for (const ids of batches(released, 15)) {
    const { data, error } = await supabase.rpc('get_studio_project_list_details', { p_org_id: org, p_project_ids: ids }).abortSignal(signal)
    if (error) throw error
    for (const [id, details] of Object.entries(data as Record<string, { phase: string }>)) phases.set(id, details.phase)
  }
  return { snapshots, phases }
}

export function useClientList(org: string) {
  const { user } = useSession()
  return useQuery({
    queryKey: ['crm', user?.id, org, 'client-list-display'],
    enabled: Boolean(user && org),
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const [clients, enquiries] = await Promise.all([
        readPages<ClientRecord>((from, to) => supabase.from('crm_clients')
          .select('*,crm_client_contacts(is_primary,crm_contacts(name,email,stakeholders(created_at)))')
          .order('created_at', { referencedTable: 'crm_client_contacts.crm_contacts.stakeholders', ascending: false })
          .limit(1, { referencedTable: 'crm_client_contacts.crm_contacts.stakeholders' })
          .eq('organization_id', org).order('id').range(from, to).abortSignal(signal)),
        readPages<ClientEnquiry>((from, to) => supabase.from('crm_enquiries')
          .select('client_id,workspace_id,status,created_at,updated_at,crm_history(event,created_at,detail)')
          .eq('organization_id', org).not('client_id', 'is', null).in('crm_history.event', ['stage_changed', 'converted', 'project_removed']).not('crm_history.actor_id', 'is', null)
          .order('id', { referencedTable: 'crm_history', ascending: false }).limit(1, { referencedTable: 'crm_history' })
          .order('updated_at', { ascending: false }).order('id').range(from, to).abortSignal(signal)),
      ])
      const projects = await readClientProjects(clients, signal)
      const projectIds = [...new Set(Array.from(projects.values()).flatMap(({ projects }) => projects.map((project) => project.id)))]
      const { snapshots, phases } = await readProjectDisplay(org, projectIds, signal)
      const enquiriesByClient = new Map<string, ClientEnquiry[]>()
      for (const enquiry of enquiries) {
        const group = enquiriesByClient.get(enquiry.client_id)
        if (group) group.push(enquiry)
        else enquiriesByClient.set(enquiry.client_id, [enquiry])
      }
      return clients.map((client) => {
        const linked = projects.get(client.id)
        return deriveClient(client, linked?.projects ?? [], enquiriesByClient.get(client.id) ?? [], snapshots, phases, linked?.latestEvent)
      })
    },
  })
}
