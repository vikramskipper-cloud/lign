// Local-only CRM integration test. Uses the deployed SQL routines via PostgREST.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ensureAcceptedProposal } from './agree-brief.mjs'
import { signInLocal } from './helpers/local-browser-auth.mjs'

const require = createRequire(new URL('../../app/package.json', import.meta.url))
const { createClient } = require('@supabase/supabase-js')
const config = JSON.parse(readFileSync(new URL('../../ops/.tmp/access-local.json', import.meta.url)))
const fixture = JSON.parse(readFileSync(new URL('../../ops/.tmp/planning-fixture.json', import.meta.url)))
assert.equal(config.API_URL, 'http://127.0.0.1:58321')
const options = { auth: { persistSession: false, autoRefreshToken: false } }
const service = createClient(config.API_URL, config.SERVICE_ROLE_KEY, options)
const anon = createClient(config.API_URL, config.ANON_KEY, options)
const ok = (result) => { assert.equal(result.error, null, result.error?.message); return result.data }
async function login(person) {
  const client = createClient(config.API_URL, config.ANON_KEY, options)
  let result = await client.auth.signInWithPassword({ email: person.email, password: fixture.password })
  if (result.error?.status >= 500) result = await client.auth.signInWithPassword({ email: person.email, password: fixture.password })
  ok(result)
  return client
}
const owner = await login(fixture.people.owner)
const memberApi = await login(fixture.people.senior)
const outsider = await login(fixture.people.junior)
const createOrg = async () => {
  const org = ok(await service.from('organizations').insert({
    name: 'CRM test studio', slug: 'crm-test-' + randomUUID(),
  }).select('id').single()).id
  ok(await service.from('organization_members').insert({
    organization_id: org, user_id: fixture.people.owner.userId, role: 'owner', status: 'active', activated_at: new Date().toISOString(),
  }))
  return org
}
const createWorkspace = async (organization, name) => ok(await owner.rpc('create_workspace_team', {
  p_organization_id: organization, p_name: name, p_lead_user_id: null, p_member_user_ids: [],
}))
const org = await createOrg()
const otherOrg = await createOrg()
const soloOrg = await createOrg()
const soloWorkspace = await createWorkspace(soloOrg, 'Solo studio')
const workspace = await createWorkspace(org, 'Architecture')
const second = await createWorkspace(org, 'Interiors')
const foreignWorkspace = await createWorkspace(otherOrg, 'Other studio')
ok(await service.from('organization_members').insert({
  organization_id: org, user_id: fixture.people.senior.userId, role: 'member', status: 'active', activated_at: new Date().toISOString(),
}))
const member = ok(await owner.rpc('assign_workspace_architect', {
  p_workspace_id: workspace, p_user_id: fixture.people.senior.userId, p_role: 'member',
}))

const enquiryData = {
  name: 'Riverside restaurant', company: 'Riverside Ltd', email: 'riverside@example.com',
  requirements: 'Refit the dining room', timeline: 'Before September', budget: 'GBP 40,000',
  notes: 'Internal negotiation only', source: 'Referral', assigned_member_id: member, follow_up_on: '2026-12-01',
}
const save = (api, data, id = null, expected = null) => api.rpc('crm_save_enquiry', {
  p_workspace: workspace, p_id: id, p_data: data, p_expected: expected,
})
const enquiry = ok(await save(owner, enquiryData))
const unassigned = ok(await save(owner, { ...enquiryData, name: 'Unassigned test', company: null, assigned_member_id: '' }))
const setModule = (enabled, access = 'owners_admins') =>
  owner.rpc('crm_set_module', { p_org: org, p_enabled: enabled, p_access: access }).then(ok)
assert.deepEqual(ok(await owner.rpc('crm_get_module', { p_org: org })), { enabled: true, access: 'owners_admins', allowed: true, canManage: true })
assert.equal(ok(await memberApi.from('crm_enquiries').select('id').in('id', [enquiry, unassigned])).length, 0)
assert.equal(ok(await outsider.from('crm_enquiries').select('id').eq('id', enquiry)).length, 0)
assert((await anon.from('crm_enquiries').select('id').eq('id', enquiry)).error)
assert((await memberApi.rpc('crm_set_module', { p_org: org, p_enabled: false, p_access: 'all_members' })).error)
await setModule(true, 'all_members')
assert.equal(ok(await memberApi.from('crm_enquiries').select('id').in('id', [enquiry, unassigned])).length, 2)
assert((await memberApi.rpc('crm_manage_intake', { p_workspace: workspace, p_channel: 'form', p_action: 'rotate' })).error)
assert((await memberApi.from('crm_enquiries').update({ status: 'won' }).eq('id', enquiry)).error)
const assigned = ok(await memberApi.from('crm_enquiries').select('updated_at').eq('id', enquiry).single())
assert((await save(memberApi, { ...enquiryData, status: 'lost' }, enquiry, assigned.updated_at)).error?.code === '22023')
for (const status of ['contacted', 'scoping', 'proposal_sent', 'won']) {
  const denied = await save(memberApi, { ...enquiryData, status }, enquiry, assigned.updated_at)
  assert.equal(denied.error?.code, '22023')
}
ok(await memberApi.rpc('crm_log_enquiry_touchpoint', {
  p_enquiry: enquiry, p_expected: assigned.updated_at, p_data: { outcome: 'spoke', followUp: 'keep' },
}))
assert((await save(owner, enquiryData, enquiry, assigned.updated_at)).error?.code === 'PT409')
assert.equal(ok(await owner.from('crm_history').select('event').eq('enquiry_id', enquiry)).some((event) => event.event === 'stage_changed'), true)
const search = ok(await owner.rpc('crm_list', {
  p_org: org, p_workspace: workspace, p_tab: 'enquiries', p_search: 'riverside', p_status: 'contacted', p_assignee: member, p_due: '2026-12-08', p_page: 0,
}))
assert.deepEqual(search.rows.map((row) => row.id), [enquiry])
assert(search.rows[0].assignee_name)

const ownerId = fixture.people.owner.userId
const seniorId = fixture.people.senior.userId
const assignmentOptions = (studio) => owner.rpc('crm_enquiry_assignment_options', { p_org: studio }).then(ok)
assert.equal((await assignmentOptions(org)).soleAssigneeId, null)
assert.equal((await assignmentOptions(soloOrg)).soleAssigneeId, ownerId)
const assignmentRecord = (id) => owner.from('crm_enquiries').select('*').eq('id', id).single().then(ok)
const assignmentAudit = async (id) => (await owner.from('crm_history').select('detail').eq('enquiry_id', id)
  .eq('event', 'assignee_changed').order('id').then(ok)).map(({ detail }) => detail)
const queueEntry = (name) => save(owner, { name }).then(ok)
const contactedEntry = await queueEntry('Pick up by contact')
const utcContactTime = new Date(Date.now() - 60 * 60 * 1000).toISOString()
ok(await service.from('crm_enquiries').update({ created_at: utcContactTime }).eq('id', contactedEntry))
const logTouchpoint = async (api, p_enquiry, p_data) => ok(await api.rpc('crm_log_enquiry_touchpoint', {
  p_enquiry, p_expected: (await assignmentRecord(p_enquiry)).updated_at, p_data,
}))
await logTouchpoint(memberApi, contactedEntry, { kind: 'note', note: 'Internal note only' })
await logTouchpoint(memberApi, contactedEntry, { outcome: 'no_answer', followUp: 'none' })
assert.equal((await assignmentRecord(contactedEntry)).assigned_user_id, null)
await logTouchpoint(memberApi, contactedEntry, { outcome: 'spoke', followUp: 'none', occurredAt: utcContactTime })
assert.equal((await assignmentRecord(contactedEntry)).assigned_user_id, seniorId)
const actualContact = ok(await owner.from('crm_history').select('detail').eq('enquiry_id', contactedEntry)
  .eq('event', 'contact_logged').eq('detail->>outcome', 'spoke').single())
assert.equal(new Date(actualContact.detail.occurredAt).toISOString(), utcContactTime)
await logTouchpoint(owner, contactedEntry, { outcome: 'spoke', followUp: 'none' })
assert.equal((await assignmentRecord(contactedEntry)).assigned_user_id, seniorId)
assert.deepEqual((await assignmentAudit(contactedEntry)).map(({ assignment }) => assignment), ['picked_up'])
// A late entry changes follow-up only through its explicit follow-up choice.
const datedEnquiry = await queueEntry('Dated contact pilot')
const dayAgo = (days, hours = 12) => {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() - days)
  date.setUTCHours(hours, 0, 0, 0)
  return date.toISOString()
}
ok(await service.from('crm_enquiries').update({ created_at: dayAgo(4) }).eq('id', datedEnquiry))
const saveDatedContact = async (p_data) => owner.rpc('crm_log_enquiry_touchpoint', {
  p_enquiry: datedEnquiry, p_expected: (await assignmentRecord(datedEnquiry)).updated_at,
  p_data: { followUp: 'none', ...p_data },
})
assert.equal((await saveDatedContact({ kind: 'site_visit', outcome: 'held', occurredAt: dayAgo(5) })).error?.code, '22023')
assert.equal((await saveDatedContact({ kind: 'site_visit', outcome: 'no_answer', occurredAt: dayAgo(2) })).error?.code, '22023')
ok(await saveDatedContact({ kind: 'site_visit', outcome: 'held', occurredAt: dayAgo(2) }))
ok(await saveDatedContact({ kind: 'email', outcome: 'sent', occurredAt: dayAgo(3), portfolioUrl: 'https://example.test/work' }))
let dated = await assignmentRecord(datedEnquiry)
assert.equal(dated.status, 'contacted')
assert.equal(dated.last_contact_outcome, 'held')
const datedHistory = ok(await owner.from('crm_history').select('id,actor_id,event,detail').eq('enquiry_id', datedEnquiry).order('id'))
const automatic = datedHistory.find(({ event }) => event === 'stage_changed')
assert.equal(automatic.actor_id, ownerId)
assert.deepEqual([automatic.detail.automatic, automatic.detail.kind, automatic.detail.outcome], [true, 'site_visit', 'held'])
const lastSaved = datedHistory.find(({ detail }) => detail.outcome === 'sent')
assert.equal(dated.follow_up_set_by_touchpoint_id, lastSaved.id)
const editDated = async (p_change, p_data) => owner.rpc('crm_change_touchpoint', {
  p_enquiry: datedEnquiry, p_expected: (await assignmentRecord(datedEnquiry)).updated_at,
  p_touchpoint: lastSaved.id, p_change, p_data,
})
assert.equal((await editDated('edit', { ...lastSaved.detail, occurredAt: dayAgo(5) })).error?.code, '22023')
ok(await editDated('edit', { ...lastSaved.detail, occurredAt: dayAgo(2, 11) }))
dated = await assignmentRecord(datedEnquiry)
assert.equal(dated.last_contact_outcome, 'sent')
ok(await editDated('delete', {}))
assert.equal((await assignmentRecord(datedEnquiry)).last_contact_outcome, 'held')

const setAssignee = async (assigned_user_id) => {
  const record = await assignmentRecord(contactedEntry)
  ok(await save(owner, { ...record, assigned_member_id: null, assigned_user_id }, contactedEntry, record.updated_at))
}
await setAssignee(ownerId)
await setAssignee(null)
await setAssignee(seniorId)
const [, reassigned, returned, assignedTo] = await assignmentAudit(contactedEntry)
assert.equal(reassigned.assignment, 'reassigned')
assert(reassigned.assignedBy && reassigned.previousAssignee && reassigned.assignee)
assert.notEqual(reassigned.previousAssignee, reassigned.assignee)
assert.equal(returned.assignment, 'returned')
assert.equal(assignedTo.assignment, 'assigned')

const followUpEntry = await queueEntry('Pick up by follow-up')
const futureFollowUp = '2099-01-02'
const plan = async (api, date, action) => {
  const record = await assignmentRecord(followUpEntry)
  ok(await save(api, { ...record, follow_up_on: date, next_follow_up_action: action }, followUpEntry, record.updated_at))
}
await plan(memberApi, futureFollowUp, 'Call back')
await plan(owner, '2099-01-03', 'Send details')
assert.equal((await assignmentRecord(followUpEntry)).assigned_user_id, seniorId)
assert.deepEqual((await assignmentAudit(followUpEntry)).map(({ assignment }) => assignment), ['picked_up'])
const missedWithPlan = await queueEntry('Missed call with follow-up')
await logTouchpoint(memberApi, missedWithPlan, {
  outcome: 'no_answer', followUp: 'schedule', nextDate: futureFollowUp, nextAction: 'Try again',
})
assert.equal((await assignmentRecord(missedWithPlan)).assigned_user_id, seniorId)
assert.equal((await assignmentRecord(missedWithPlan)).status, 'new')
const correction = await queueEntry('Correct stage')
await logTouchpoint(owner, correction, { outcome: 'spoke', followUp: 'none' })
const correctionRecord = await assignmentRecord(correction)
assert.equal((await save(owner, { ...correctionRecord, status: 'new' }, correction, correctionRecord.updated_at)).error?.code, '22023')
ok(await save(owner, { ...correctionRecord, status: 'new', stage_note: 'Wrong enquiry was selected' }, correction, correctionRecord.updated_at))
assert.equal((await assignmentRecord(correction)).status, 'new')
const correctionHistory = ok(await owner.from('crm_history').select('event,detail,actor_id').eq('enquiry_id', correction)
  .in('event', ['stage_changed', 'stage_corrected']).order('id'))
assert.deepEqual(correctionHistory.map(({ event }) => event), ['stage_changed', 'stage_corrected'])
assert.equal(correctionHistory[1].actor_id, ownerId)
assert.equal(correctionHistory[1].detail.note, 'Wrong enquiry was selected')

const junkName = 'Junk lifecycle fixture'
const junkEnquiry = ok(await memberApi.rpc('crm_save_enquiry', {
  p_workspace: workspace, p_id: null, p_data: { name: junkName, estimated_value: 800, currency: 'USD' },
}))
await logTouchpoint(memberApi, junkEnquiry, {
  kind: 'call', outcome: 'spoke', followUp: 'schedule', nextDate: '2099-12-15', nextAction: 'Send notes',
})
const manageJunk = async (api, p_action, extra = {}, id = junkEnquiry) => api.rpc('crm_manage_enquiry_junk', {
  p_enquiry: id, p_expected: (await assignmentRecord(id)).updated_at, p_action, ...extra,
})
const junkList = (p_status) => owner.rpc('crm_list', {
  p_org: org, p_workspace: workspace, p_tab: 'enquiries', p_search: junkName, p_status, p_assignee: '', p_due: null, p_page: 0,
}).then(ok)
const deleteJunk = (api) => api.rpc('crm_manage_record', {
  p_org: org, p_kind: 'enquiry', p_id: junkEnquiry, p_action: 'delete',
})
assert.equal((await deleteJunk(owner)).error?.code, '22023')
assert.equal((await manageJunk(outsider, 'mark', { p_reason: 'Spam' })).error?.code, '42501')
assert.equal((await manageJunk(memberApi, 'mark', { p_reason: ' ' })).error?.code, '22023')
assert.equal((await manageJunk(memberApi, 'mark', { p_reason: 'Spam', p_expected: '2000-01-01T00:00:00Z' })).error?.code, 'PT409')
ok(await manageJunk(memberApi, 'mark', { p_reason: 'Duplicate website enquiry' }))
const movedToJunk = await assignmentRecord(junkEnquiry)
assert.equal(movedToJunk.status, 'contacted')
assert.equal(movedToJunk.junked_by, seniorId)
assert.equal(movedToJunk.follow_up_on, null)
assert.equal(movedToJunk.follow_up_set_by_touchpoint_id, null)
assert.equal((await junkList('')).total, 0)
assert.equal((await junkList('contacted')).total, 0)
const junkView = await junkList('junk')
assert.deepEqual(junkView.rows.map(({ id }) => id), [junkEnquiry])
assert.equal(junkView.values, undefined)
assert.equal((await save(owner, { ...movedToJunk, name: 'Edited junk' }, junkEnquiry, movedToJunk.updated_at)).error?.code, '22023')
assert.equal((await memberApi.rpc('crm_log_enquiry_touchpoint', {
  p_enquiry: junkEnquiry, p_expected: movedToJunk.updated_at, p_data: { kind: 'note', note: 'Change while junked' },
})).error?.code, '22023')
assert.equal((await manageJunk(memberApi, 'restore')).error?.code, '42501')
assert.equal((await deleteJunk(memberApi)).error?.code, '42501')
assert.equal((await manageJunk(owner, 'restore', { p_follow_up: '2000-01-01' })).error?.code, '22023')
ok(await manageJunk(owner, 'restore', { p_follow_up: '2099-12-16', p_next_action: 'Confirm details' }))
const restoredEnquiry = await assignmentRecord(junkEnquiry)
assert.equal(restoredEnquiry.junked_at, null)
assert.equal(restoredEnquiry.follow_up_on, '2099-12-16')
assert.equal(restoredEnquiry.status, 'contacted')
assert.equal((await junkList('contacted')).total, 1)
const junkAudit = ok(await owner.from('crm_history').select('event,actor_id,detail').eq('enquiry_id', junkEnquiry)
  .in('event', ['enquiry_junked', 'enquiry_restored']).order('id'))
assert.deepEqual(junkAudit.map(({ event, actor_id }) => [event, actor_id]), [['enquiry_junked', seniorId], ['enquiry_restored', ownerId]])
ok(await manageJunk(owner, 'mark', { p_reason: 'Confirmed duplicate' }))
ok(await deleteJunk(owner))
assert.equal(ok(await owner.from('crm_enquiries').select('id').eq('id', junkEnquiry).maybeSingle()), null)

const soloEntry = ok(await owner.rpc('crm_create_enquiry', {
  p_org: soloOrg, p_request: randomUUID(), p_data: { name: 'Solo enquiry', title: 'Solo enquiry', assigned_user_id: null },
}))
assert.equal((await assignmentRecord(soloEntry)).assigned_user_id, ownerId)

const reference = Buffer.from('%PDF-1.4\nReference fixture\n%%EOF')
const reservation = ok(await memberApi.rpc('crm_reserve_file', {
  p_enquiry: enquiry, p_name: 'Reference.pdf', p_mime: 'application/pdf', p_bytes: reference.byteLength,
}))
ok(await memberApi.storage.from('crm-references').upload(reservation.path, reference, { contentType: 'application/pdf' }))
ok(await memberApi.rpc('crm_finish_file', { p_file: reservation.id }))
assert(ok(await owner.storage.from('crm-references').createSignedUrl(reservation.path, 60)).signedUrl)
assert((await outsider.storage.from('crm-references').createSignedUrl(reservation.path, 60)).error)

const date = ok(await owner.from('crm_enquiries').select('updated_at').eq('id', enquiry).single()).updated_at
const answers = { objective: '', deliverables: '', scope: enquiryData.requirements, schedule: enquiryData.timeline }
const brief = { disciplines: ['architecture'], items: [], references: [],
  fields: Object.entries(answers).map(([id, answer]) => ({ id, label: id, answer })) }
const args = { p_workspace: workspace, p_name: 'Riverside Fit-out', p_code: 'RF', p_lead: null, p_client: null,
  p_enquiry: enquiry, p_request: randomUUID(), p_brief: brief, p_expected: date }
assert((await memberApi.rpc('crm_create_project', args)).error?.code === '42501')
assert((await owner.rpc('crm_create_project', { ...args, p_brief: {} })).error)
assert.equal(ok(await owner.from('crm_clients').select('id').eq('workspace_id', workspace)).length, 0)
assert.equal(ok(await owner.from('project_directory').select('id').eq('workspace_id', workspace).eq('code', 'RF')).length, 0)
await setModule(false, 'all_members')
assert((await owner.rpc('crm_create_project', args)).error?.code === '22023')
assert.equal(ok(await owner.from('crm_enquiries').select('id').eq('id', enquiry)).length, 0)
await setModule(true, 'all_members')
const project = ok(await owner.rpc('crm_create_project', args))
assert.equal(ok(await owner.rpc('crm_create_project', args)), project)
assert.equal(ok(await owner.rpc('crm_create_project', { ...args, p_request: randomUUID() })), project)
const briefEntry = await queueEntry('Pick up by starting brief')
const briefEntryPayload = { ...args, p_enquiry: briefEntry, p_expected: (await assignmentRecord(briefEntry)).updated_at,
  p_name: 'Pickup example', p_code: 'PICK', p_request: randomUUID() }
ok(await owner.rpc('crm_create_project', briefEntryPayload))
ok(await owner.rpc('crm_create_project', briefEntryPayload))
assert.equal((await assignmentRecord(briefEntry)).assigned_user_id, ownerId)
assert.deepEqual((await assignmentAudit(briefEntry)).map(({ assignment }) => assignment), ['picked_up'])
const converted = ok(await owner.from('crm_enquiries').select('*').eq('id', enquiry).single())
assert.equal(converted.status, 'scoping')
assert.equal(converted.follow_up_on, enquiryData.follow_up_on)
assert.equal(converted.closed_at, null)
assert.equal(converted.proposal_managed, true)
assert.equal(ok(await owner.rpc('lign_project_ready_for_design', { p_project_id: project })), false)
assert.equal((await save(owner, { ...enquiryData, status: 'won' }, enquiry, converted.updated_at)).error?.code, '22023')
assert.equal(converted.project_id, project)
assert(converted.converted_at)
assert.equal(converted.converted_by, fixture.people.owner.userId)
const stored = ok(await owner.from('project_briefs').select('document').eq('project_id', project).single()).document
assert.equal(stored.fields.find((field) => field.id === 'scope').answer, enquiryData.requirements)
assert(!JSON.stringify(stored).includes(enquiryData.notes))
assert(!JSON.stringify(stored).includes(enquiryData.budget))
assert.equal(ok(await service.from('project_participants').select('role').eq('project_id', project)).some((row) => row.role === 'approver'), false)
const existing = { ...args, p_enquiry: null, p_client: converted.client_id, p_workspace: second, p_name: 'Second commission', p_request: randomUUID() }
assert.ok(ok(await owner.rpc('crm_create_project', existing)))
assert.equal(ok(await owner.rpc('crm_related_projects', { p_client: converted.client_id })).length, 2)
const repeated = ok(await save(owner, { ...enquiryData, title: 'Same client, new work', email: 'RIVERSIDE@example.com' }))
const repeatVersion = ok(await owner.from('crm_enquiries').select('updated_at').eq('id', repeated).single()).updated_at
const match = (api, id) => api.rpc('crm_enquiry_existing_client', { p_enquiry: id })
assert.deepEqual(ok(await match(owner, repeated)), { id: converted.client_id, name: enquiryData.company })
assert.equal((await match(outsider, repeated)).error?.code, '42501')
const third = ok(await owner.rpc('crm_create_project', { ...args, p_workspace: second, p_enquiry: repeated,
  p_expected: repeatVersion, p_name: 'Another Riverside Project', p_code: 'RF2', p_request: randomUUID() }))
assert.equal(ok(await service.from('projects').select('client_id').eq('id', third).single()).client_id, converted.client_id)
const clientMatchOrg = await createOrg()
const clientMatchWorkspace = await createWorkspace(clientMatchOrg, 'Client match checks')
async function createCompanyEnquiry(company) {
  const id = ok(await owner.rpc('crm_save_enquiry', {
    p_workspace: clientMatchWorkspace, p_id: null,
    p_data: { name: 'Shared contact', company, email: 'shared-contact@example.test' },
  }))
  const version = ok(await owner.from('crm_enquiries').select('updated_at').eq('id', id).single()).updated_at
  return { id, version }
}
const companyA = await createCompanyEnquiry('Original Studio')
assert.equal(ok(await match(owner, companyA.id)), null)
async function convertCompany(enquiry, code) {
  const id = ok(await owner.rpc('crm_create_project', {
    ...args, p_workspace: clientMatchWorkspace, p_enquiry: enquiry.id,
    p_expected: enquiry.version, p_code: code, p_request: randomUUID(),
  }))
  return ok(await service.from('projects').select('client_id').eq('id', id).single()).client_id
}
const clientA = await convertCompany(companyA, 'OS')
const repeatCompany = await createCompanyEnquiry('original studio')
assert.equal(ok(await match(owner, repeatCompany.id)).id, clientA)
const companyB = await createCompanyEnquiry('Different Studio')
assert.equal(ok(await match(owner, companyB.id)), null)
const clientB = await convertCompany(companyB, 'DS')
assert.notEqual(clientB, clientA)
assert.equal(ok(await owner.from('crm_clients').select('name').eq('id', clientB).single()).name, 'Different Studio')

const reopenOrg = await createOrg()
const reopenWorkspace = await createWorkspace(reopenOrg, 'Reopen checks')
const saveStage = (id, stage, expected = null, reason = null) => owner.rpc('crm_save_enquiry', {
  p_workspace: reopenWorkspace, p_id: id, p_expected: expected,
  p_data: { name: 'Reopen fixture', status: stage, lost_reason: reason, follow_up_on: '2099-12-20',
    ...(stage === 'reopen' ? { reschedule_on_reopen: false } : {}) },
})
const stageFields = (id) => owner.from('crm_enquiries').select('status,lost_reason,closed_at,updated_at,follow_up_on').eq('id', id).single().then(ok)
for (const stage of ['contacted', 'scoping', 'proposal_sent', 'won', 'lost']) {
  assert.equal((await saveStage(null, stage, null, 'Attempt to skip intake')).error?.code, '22023')
}
for (const stage of ['new', 'contacted']) {
  const id = ok(await saveStage(null, 'new'))
  if (stage === 'contacted') await logTouchpoint(owner, id, { outcome: 'spoke', followUp: 'keep' })
  const before = await stageFields(id)
  assert.equal((await saveStage(id, 'lost', before.updated_at)).error?.code, '22023')
  ok(await saveStage(id, 'lost', before.updated_at, 'Client postponed'))
  const lostState = await stageFields(id)
  assert.equal(lostState.lost_reason, 'Client postponed')
  ok(await saveStage(id, 'reopen', lostState.updated_at))
  const reopened = await stageFields(id)
  assert.equal(reopened.status, stage)
  assert.equal(reopened.lost_reason, null)
  assert.equal(reopened.closed_at, null)
  assert.equal(reopened.follow_up_on, null)
  const loss = ok(await owner.from('crm_history').select('detail').eq('enquiry_id', id)
    .eq('event', 'stage_changed').contains('detail', { to: 'lost' }).single())
  assert.equal(loss.detail.reason, 'Client postponed')
}
const legacyLost = ok(await service.from('crm_enquiries').insert({
  organization_id: reopenOrg, workspace_id: reopenWorkspace, title: 'Legacy lost enquiry',
  name: 'Legacy lost enquiry', source: 'manual', status: 'lost', lost_reason: 'No earlier stage was recorded',
}).select('id').single()).id
ok(await saveStage(legacyLost, 'reopen', (await stageFields(legacyLost)).updated_at))
assert.equal((await stageFields(legacyLost)).status, 'new')
const closureFields = () => owner.from('crm_enquiries').select('status,follow_up_on,closed_at,updated_at').eq('id', unassigned).single().then(ok)
const unassignedVersion = (await closureFields()).updated_at
const unassignedData = { ...enquiryData, name: 'Unassigned test', company: null, assigned_member_id: '', estimated_value: 1200000, currency: 'INR' }
ok(await save(owner, { ...unassignedData, status: 'lost', lost_reason: 'Timing' }, unassigned, unassignedVersion))
const lostEnquiry = await closureFields()
assert.equal(lostEnquiry.follow_up_on, null)
assert(lostEnquiry.closed_at)
ok(await save(owner, { ...unassignedData, status: 'lost', lost_reason: 'Timing', notes: 'Revised notes' }, unassigned, lostEnquiry.updated_at))
const editedLost = await closureFields()
assert.equal(editedLost.closed_at, lostEnquiry.closed_at)
assert.equal(editedLost.follow_up_on, null)
ok(await save(owner, { ...unassignedData, status: 'reopen', follow_up_on: null, reschedule_on_reopen: false }, unassigned, editedLost.updated_at))
const reopenedEnquiry = await closureFields()
assert.equal(reopenedEnquiry.status, 'new')
assert.equal(reopenedEnquiry.closed_at, null)
assert.equal(reopenedEnquiry.follow_up_on, null)
assert.equal((await save(owner, unassignedData, unassigned, reopenedEnquiry.updated_at)).error?.code, '22023')
assert.equal((await save(owner, { ...unassignedData, follow_up_on: null, phone: '12' }, unassigned, reopenedEnquiry.updated_at)).error?.code, '22023')
ok(await save(owner, { ...unassignedData, follow_up_on: null }, unassigned, reopenedEnquiry.updated_at))
assert(ok(await owner.from('crm_history').select('event').eq('enquiry_id', unassigned)).some(({ event }) => event === 'details_edited'))
// Existing overdue follow-ups can still be viewed and edited around.
ok(await service.from('crm_enquiries').update({ follow_up_on: '2000-01-01' }).eq('id', unassigned))
ok(await save(owner, { ...unassignedData, follow_up_on: '2000-01-01', title: 'Unassigned test' }, unassigned, (await closureFields()).updated_at))
assert.equal((await closureFields()).follow_up_on, '2000-01-01')
assert((await owner.rpc('crm_manage_record', { p_org: org, p_kind: 'client', p_id: converted.client_id, p_action: 'delete' })).error?.code === '22023')
assert((await owner.rpc('crm_create_project', { ...existing, p_workspace: foreignWorkspace, p_request: randomUUID() })).error)
const guest = ok(await service.from('stakeholders').insert({
  workspace_id: workspace, user_id: fixture.people.junior.userId, email: fixture.people.junior.email, status: 'active',
}).select('id').single()).id
ok(await owner.rpc('add_project_participant', {
  p_project_id: project, p_workspace_member_id: null, p_stakeholder_id: guest, p_role: 'observer',
}))
assert.equal(ok(await outsider.from('project_directory').select('id').eq('id', project)).length, 1)
assert.equal(ok(await outsider.from('crm_enquiries').select('id').eq('id', enquiry)).length, 0)
assert.equal(ok(await outsider.rpc('crm_related_projects', { p_client: converted.client_id })).length, 0)
assert.equal(ok(await outsider.rpc('crm_client_details', { p_client: converted.client_id })), null)
const clientDetails = ok(await owner.rpc('crm_client_details', { p_client: converted.client_id }))
assert.equal(clientDetails.contacts.filter((person) => person.is_primary).length, 1)
assert(clientDetails.contacts.some((person) => person.projects.some((access) => access.id === project && access.role === 'observer')))
const activeContact = clientDetails.contacts.find((person) => person.projects.some((access) => access.id === project))
const clientId = converted.client_id
const profile = ok(await owner.rpc('crm_client_profile', { p_client: clientId }))
assert.equal(profile.clientSince, converted.created_at.slice(0, 10))
assert(profile.members.some((person) => person.id === fixture.people.senior.userId))
const clientBeforeEdit = ok(await owner.from('crm_clients').select('updated_at,name,kind').eq('id', clientId).single())
const profileUpdate = {
  p_client: clientId, p_expected: clientBeforeEdit.updated_at,
  p_data: { name: clientBeforeEdit.name, kind: clientBeforeEdit.kind, industry: 'Café/Restaurant', address: '12 River Road',
    website: 'https://riverside.example.com', relationship_lead_id: fixture.people.senior.userId, client_since: '' },
}
ok(await owner.rpc('crm_update_client_profile', profileUpdate))
assert.equal(ok(await owner.rpc('crm_client_profile', { p_client: clientId })).leadName !== null, true)
assert.equal((await owner.rpc('crm_update_client_profile', profileUpdate)).error?.code, 'PT409')
assert.equal(ok(await outsider.rpc('crm_client_profile', { p_client: clientId })), null)
const noteAction = (api, action, id, body) => api.rpc('crm_change_client_note', {
  p_client: clientId, p_action: action, p_note: id, p_body: body,
})
const note = ok(await noteAction(memberApi, 'add', null, 'Confirm finish samples'))
assert.equal((await noteAction(owner, 'edit', note, 'Overwrite')).error?.code, '42501')
assert.equal((await noteAction(outsider, 'delete', note, null)).error?.code, '42501')
ok(await noteAction(memberApi, 'edit', note, 'Check finish samples'))
ok(await noteAction(owner, 'pin', note, null))
const timeline = (api, filter = 'all', page = 0) =>
  api.rpc('crm_client_timeline', { p_client: clientId, p_filter: filter, p_page: page }).then(ok)
assert.equal((await timeline(owner)).rows[0].body, 'Check finish samples')
assert.equal((await timeline(outsider)).rows.length, 0)
await Promise.all(Array.from({ length: 21 }, (_, index) => noteAction(memberApi, 'add', null, 'Note ' + index).then(ok)))
const notesPageOne = await timeline(owner, 'notes')
const notesPageTwo = await timeline(owner, 'notes', 1)
assert.equal(notesPageOne.rows.length, 20)
assert.equal(notesPageOne.hasMore, true)
assert.equal(notesPageTwo.rows.length, 2)
assert.equal(new Set([...notesPageOne.rows, ...notesPageTwo.rows].map((row) => row.key)).size, 22)
ok(await noteAction(owner, 'delete', note, null))

const access = {
  p_client: clientId, p_project: project, p_contact: activeContact.id,
  p_name: null, p_email: null, p_role: 'approver', p_include_completed: false,
}
assert.equal((await memberApi.rpc('crm_grant_client_project_access', access)).error?.code, '42501')
assert.deepEqual(ok(await owner.rpc('crm_grant_client_project_access', access)), { invited: false, roleChanged: true })
assert.deepEqual(ok(await owner.rpc('crm_grant_client_project_access', access)), { invited: false, roleChanged: false })
const participant = ok(await service.from('project_participants').select('id').eq('project_id', project).eq('stakeholder_id', guest).eq('status', 'active').single()).id
ok(await outsider.rpc('crm_touch_contact', { p_project: project }))
const tracked = ok(await owner.rpc('crm_client_details', { p_client: clientId })).contacts.find(({ id }) => id === activeContact.id)
assert.equal(tracked.invite_status, 'joined')
assert(tracked.last_active_at)
const currentBrief = () => owner.rpc('get_project_brief', { p_project_id: project }).then(ok)
const doc = {
  disciplines: [], fields: [
    { id: 'objective', label: 'Objective', help: '', answer: 'Test the client brief' },
    { id: 'deliverables', label: 'Deliverables', help: '', answer: 'An agreed package' },
  ],
  items: [{ id: 'sample', kind: 'mandatory', title: 'Finish sample', detail: 'Match the agreed finish', appliesTo: 'Whole project',
    priority: 'high', source: 'client', ownerProfileId: '', acceptance: 'Check a physical sample', resolution: '' }],
  references: [],
}
ok(await owner.rpc('save_project_brief', { p_project_id: project, p_document: doc,
  p_expected_version: (await currentBrief()).brief.edit_version, p_respondent_participant_id: participant }))
ok(await owner.rpc('review_project_brief', { p_project_id: project, p_expected_version: (await currentBrief()).brief.edit_version }))
ok(await owner.rpc('transition_project_brief', { p_project_id: project, p_action: 'request_agreement',
  p_expected_version: (await currentBrief()).brief.edit_version }))
const waiting = (api) => api.rpc('crm_client_waiting', { p_client: clientId }).then(ok)
const pending = (await waiting(owner)).find((item) => item.project_id === project)
assert.equal(pending.kind, 'brief')
assert.equal(pending.contact_id, activeContact.id)
assert.equal((await waiting(outsider)).length, 0)
const reminder = { p_client: clientId, p_kind: pending.kind, p_item: pending.item_id, p_contact: activeContact.id }
const requested = await Promise.all([owner.rpc('crm_remind_client', reminder), owner.rpc('crm_remind_client', reminder)])
assert.equal(requested.filter((response) => !response.error).length, 1)
assert.equal(requested.filter((response) => response.error?.code === 'PT409').length, 1)
const queuedReminder = ok(await service.from('email_outbox').select('id').eq('template', 'crm_approval_reminder')
  .eq('to_email', fixture.people.junior.email).eq('payload->>path', pending.path).single())
assert.equal(ok(await service.rpc('crm_reminder_is_current', { p_outbox: queuedReminder.id })), true)
assert.equal((await waiting(owner))[0].reminder_queued, true)
// Run the existing email worker with a real local queue and a fake provider.
const { outputFiles } = await require('esbuild').build({
  entryPoints: [fileURLToPath(new URL('../../supabase/functions/send-emails/handler.ts', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{ name: 'local-supabase', setup(build) {
    build.onResolve({ filter: /^npm:@supabase\/supabase-js@/ }, () => ({
      path: pathToFileURL(require.resolve('@supabase/supabase-js')).href, external: true,
    }))
  } }],
})
const { handleEmailRequest } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'))
const workerEnv = {
  SUPABASE_URL: config.API_URL, SUPABASE_SERVICE_ROLE_KEY: config.SERVICE_ROLE_KEY,
  APP_URL: 'http://127.0.0.1:5179', SENDGRID_API_KEY: 'local-fake-key', EMAIL_FROM: 'sender@example.test',
  EMAIL_WORKER_TOKEN: 'local-worker-test',
}
async function deliverTestEmail(id, succeeds = true) {
  const originalFetch = globalThis.fetch
  const originalDeno = globalThis.Deno
  let delivered
  try {
    globalThis.Deno = { env: { get: (key) => workerEnv[key] } }
    globalThis.fetch = async (input, init) => {
      const target = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      if (target.hostname === 'api.sendgrid.com') {
        delivered = JSON.parse(String(init.body))
        return new Response(null, { status: succeeds ? 202 : 503 })
      }
      assert.equal(target.origin, config.API_URL)
      return originalFetch(input, init)
    }
    const sent = await handleEmailRequest(new Request('http://127.0.0.1/functions/v1/send-emails', {
      method: 'POST', headers: { Authorization: 'Bearer ' + workerEnv.EMAIL_WORKER_TOKEN },
      body: JSON.stringify({ outbox_id: id }),
    }))
    assert.deepEqual(await sent.json(), succeeds ? { sent: 1, failed: 0 } : { sent: 0, failed: 1 })
    return delivered
  } finally {
    globalThis.fetch = originalFetch
    if (originalDeno === undefined) delete globalThis.Deno
    else globalThis.Deno = originalDeno
  }
}
// Use a separate enquiry so the discovery quote can be accepted before any project exists.
const quoteOrg = await createOrg()
const quoteWorkspace = await createWorkspace(quoteOrg, 'Discovery')
async function createQuoteEnquiry(name) {
  return ok(await owner.rpc('crm_save_enquiry', {
    p_workspace: quoteWorkspace, p_id: null,
    p_data: { ...enquiryData, assigned_member_id: '', name, email: 'discovery@example.test' },
  }))
}
const quoteEnquiry = await createQuoteEnquiry('Quote pilot')
const quoteTerms = {
  recipient: ' DISCOVERY@example.test ', title: 'Site visit', work: 'Visit and assess the site',
  deliverable: 'A feasibility memo', fee: '125.25', currency: 'GBP', timing: '3 days', next_step: 'Book a visit',
}
const presetTerms = {
  kind: 'service', name: 'Site measurement', work: quoteTerms.work, deliverable: quoteTerms.deliverable,
  fee: '125.25', currency: 'GBP', complimentary: false, timing: quoteTerms.timing,
}
const listPresets = (api, studio = org, includeArchived = false) =>
  api.rpc('crm_list_discovery_presets', { p_org: studio, p_include_archived: includeArchived })
const savePreset = (api, data, studio = org, id = null, version = null) =>
  api.rpc('crm_save_discovery_preset', { p_org: studio, p_preset: id, p_expected: version, p_data: data })
const archivePreset = (api, id, version, studio = org) =>
  api.rpc('crm_archive_discovery_preset', { p_org: studio, p_preset: id, p_expected: version })
assert.equal(ok(await listPresets(owner)).default_currency, 'USD')
assert.ok((await listPresets(anon)).error)
assert.equal((await listPresets(outsider)).error?.code, '42501')
assert.ok((await owner.from('crm_discovery_presets').select('id')).error)
assert.equal((await savePreset(memberApi, presetTerms)).error?.code, '42501')
for (const badTerms of [
  { name: '   ' }, { work: '\n\t' }, { timing: '' }, { currency: 'ZZZ' }, { fee: '0' }, { complimentary: true },
  { fee: '-10' }, { fee: '1.001' }, { fee: '1000000000000' }, { currency: 'JPY', fee: '500.50' },
  { kind: 'template', title: 'Site visit' },
]) {
  assert.equal((await savePreset(owner, { ...presetTerms, ...badTerms })).error?.code, '22023')
}
const presetId = ok(await savePreset(owner, presetTerms))
assert.deepEqual(ok(await listPresets(memberApi)).presets.map(({ id }) => id), [presetId])
assert.equal((await listPresets(memberApi, org, true)).error?.code, '42501')
assert.equal((await archivePreset(memberApi, presetId, 1)).error?.code, '42501')
assert.equal(ok(await listPresets(owner, otherOrg)).presets.length, 0)
assert.equal((await savePreset(owner, presetTerms, otherOrg, presetId, 1)).error?.code, '42501')
assert.equal((await archivePreset(owner, presetId, 1, otherOrg)).error?.code, '42501')
assert.equal((await savePreset(owner, { ...presetTerms, name: '  SITE   Measurement ' })).error?.details, 'preset_name')
const updates = await Promise.all(['135', '150'].map((fee) => savePreset(owner, { ...presetTerms, fee }, org, presetId, 1)))
assert.equal(updates.filter(({ error }) => !error).length, 1)
assert.equal(updates.filter(({ error }) => error?.code === 'PT409').length, 1)
assert.equal((await archivePreset(owner, presetId, 1)).error?.code, 'PT409')
ok(await archivePreset(owner, presetId, 2))
assert.equal(ok(await listPresets(memberApi)).presets.length, 0)
assert(ok(await listPresets(owner, org, true)).presets[0].archived_at)
assert.equal((await savePreset(owner, presetTerms, org, presetId, 3)).error?.code, 'PT409')
ok(await savePreset(owner, { ...presetTerms, name: 'Copy of Site measurement' }))
const templateId = ok(await savePreset(owner, {
  ...presetTerms, kind: 'template', title: quoteTerms.title, next_step: quoteTerms.next_step,
  fee: '0', currency: 'JPY', complimentary: true,
}))
assert.equal(ok(await listPresets(owner)).presets.find(({ id }) => id === templateId).fee, '0.00')
const snapshotPreset = ok(await savePreset(owner, presetTerms, quoteOrg))
ok(await owner.rpc('crm_set_module', { p_org: otherOrg, p_enabled: false, p_access: 'owners_admins' }))
assert.equal((await listPresets(owner, otherOrg)).error?.code, '42501')
assert.equal((await savePreset(owner, presetTerms, otherOrg)).error?.code, '42501')
ok(await owner.rpc('crm_set_module', { p_org: otherOrg, p_enabled: true, p_access: 'owners_admins' }))

const sendQuote = (api, version, request = randomUUID(), data = {}, enquiry = quoteEnquiry) => api.rpc('crm_send_discovery_quote', {
  p_enquiry: enquiry, p_request: request, p_previous_version: version, p_data: { ...quoteTerms, ...data },
})
const quoteList = (api) => api.rpc('crm_discovery_quote_list', { p_enquiry: quoteEnquiry })
const publicQuote = (token) => anon.rpc('crm_public_discovery_quote', { p_token: token }).then(ok)
const respondQuote = (token, decision, note = '') => anon.rpc('crm_respond_discovery_quote', {
  p_token: token, p_decision: decision, p_note: note,
}).then(ok)
const quoteJob = (id) => service.from('email_outbox').select('id,payload').eq('dedupe_key', 'crm-discovery-quote:' + id).single().then(ok)
assert.equal((await sendQuote(outsider, 0)).error?.code, '42501')
assert.equal((await quoteList(outsider)).error?.code, '42501')
assert.equal(await publicQuote('0'.repeat(64)), null)
const quoteRequest = randomUUID()
const provenance = { preset_id: snapshotPreset, preset_version: 1 }
assert.equal((await sendQuote(owner, 0, randomUUID(), { preset_id: presetId, preset_version: 1 })).error?.code, '42501')
assert.equal((await sendQuote(owner, 0, randomUUID(), { fee: '0' })).error?.code, '22023')
const firstQuote = ok(await sendQuote(owner, 0, quoteRequest, provenance))
assert.equal(ok(await sendQuote(owner, 0, quoteRequest)), firstQuote)
assert.equal((await sendQuote(owner, 0)).error?.code, 'PT409')
assert.match((await manageJunk(owner, 'mark', { p_reason: 'Spam' }, quoteEnquiry)).error?.message, /active or accepted discovery quote/)
const firstJob = await quoteJob(firstQuote)
const firstToken = firstJob.payload.token
assert.deepEqual(await publicQuote(firstToken), { status: 'queued' })
assert.equal(await respondQuote(firstToken, 'accepted'), null)
const delivery = await deliverTestEmail(firstJob.id)
assert.equal(delivery.personalizations[0].to[0].email, 'discovery@example.test')
assert(delivery.content[0].value.includes('/discovery-quote#quote=' + firstToken))
for (const value of [quoteTerms.work, quoteTerms.deliverable, quoteTerms.fee, quoteTerms.timing, quoteTerms.next_step]) {
  assert(delivery.content[0].value.includes(value))
}
const recipientView = await publicQuote(firstToken)
assert.equal(recipientView.fee, 125.25)
ok(await savePreset(owner, { ...presetTerms, fee: '235.50' }, quoteOrg, snapshotPreset, 1))
ok(await archivePreset(owner, snapshotPreset, 2, quoteOrg))
assert.deepEqual(await publicQuote(firstToken), recipientView)
assert(!JSON.stringify(recipientView).includes(enquiryData.notes))
assert(!Object.hasOwn(recipientView, 'recipient'))
assert(!Object.hasOwn(ok(await quoteList(owner))[0], 'token_hash'))
assert.equal(ok(await quoteList(owner))[0].preset_name, presetTerms.name)
assert.equal((await sendQuote(owner, 1, randomUUID(), provenance)).error?.details, 'preset_changed')
assert.equal((await sendQuote(owner, 1, randomUUID(), { recipient: 'new@example.test' })).error?.code, '22023')
const replacement = ok(await sendQuote(owner, 1, randomUUID(), { ...provenance, keep_preset_terms: true }))
const replacementJob = await quoteJob(replacement)
const replacementToken = replacementJob.payload.token
assert.deepEqual(await publicQuote(firstToken), recipientView)
assert.deepEqual(await publicQuote(replacementToken), { status: 'queued' })
ok(await service.from('email_outbox').update({ attempts: 4 }).eq('id', replacementJob.id))
await deliverTestEmail(replacementJob.id, false)
assert.equal(await publicQuote(replacementToken), null)
assert.deepEqual(await publicQuote(firstToken), recipientView)
assert.equal((await outsider.rpc('crm_retry_discovery_quote', { p_quote: replacement })).error?.code, '42501')
ok(await owner.rpc('crm_retry_discovery_quote', { p_quote: replacement }))
assert.equal(ok(await quoteList(owner))[0].id, replacement)
await deliverTestEmail(replacementJob.id)
assert.equal(await publicQuote(firstToken), null)
assert.equal(await respondQuote(firstToken, 'accepted'), null)
assert.equal(await respondQuote(replacementToken, 'changes_requested', 'Please include the service entrance'), 'changes_requested')
const finalQuote = ok(await sendQuote(owner, 2, randomUUID(), { source_quote_id: replacement }))
const finalJob = await quoteJob(finalQuote)
const finalToken = finalJob.payload.token
await deliverTestEmail(finalJob.id)
assert.equal(ok(await quoteList(owner))[0].preset_name, presetTerms.name)
const queuedAfterFinal = ok(await sendQuote(owner, 3))
const queuedAfterFinalJob = await quoteJob(queuedAfterFinal)
assert.equal(await respondQuote(finalToken, 'accepted'), 'accepted')
assert.equal(await respondQuote(finalToken, 'changes_requested', 'Retry'), 'accepted')
assert.equal(await publicQuote(queuedAfterFinalJob.payload.token), null)
assert.equal(ok(await quoteList(owner))[0].status, 'withdrawn')
assert.equal((await sendQuote(owner, 4)).error?.code, '22023')
const discoveryEnquiry = ok(await owner.from('crm_enquiries').select('status,project_id,updated_at').eq('id', quoteEnquiry).single())
assert.equal(discoveryEnquiry.status, 'new')
assert.equal(discoveryEnquiry.project_id, null)
const quoteProject = ok(await owner.rpc('crm_create_project', { ...args, p_workspace: quoteWorkspace, p_enquiry: quoteEnquiry,
  p_expected: discoveryEnquiry.updated_at, p_name: 'Discovery pilot project', p_code: 'DPP', p_request: randomUUID() }))
assert.equal(ok(await owner.rpc('lign_project_ready_for_design', { p_project_id: quoteProject })), false)
const scopingState = () => owner.from('crm_enquiries').select('status,updated_at,follow_up_on,lost_reason')
  .eq('id', quoteEnquiry).single().then(ok)
const moveScoping = async (changes) => owner.rpc('crm_save_enquiry', {
  p_workspace: quoteWorkspace, p_id: quoteEnquiry, p_expected: (await scopingState()).updated_at,
  p_data: { name: 'Quote pilot', ...changes },
})
const projectStatus = () => owner.from('projects').select('status').eq('id', quoteProject).single().then(ok)
assert.equal((await scopingState()).status, 'scoping')
assert.equal(ok(await owner.rpc('crm_project_open_enquiry', { p_project: quoteProject })).id, quoteEnquiry)
assert.match((await manageJunk(owner, 'mark', { p_reason: 'Spam' }, quoteEnquiry)).error?.message, /linked to a project/)
assert.deepEqual(ok(await owner.rpc('crm_project_brief_enquiry', { p_project: quoteProject })), {
  request: enquiryData.requirements, location: null, clientBudget: enquiryData.budget, targetTiming: enquiryData.timeline,
})
assert.equal(ok(await outsider.rpc('crm_project_brief_enquiry', { p_project: quoteProject })), null)
assert.ok((await anon.rpc('crm_project_brief_enquiry', { p_project: quoteProject })).error)
const noProposal = ok(await owner.from('projects').select('project_proposals(project_id)').eq('id', quoteProject).single()).project_proposals
assert.equal(Array.isArray(noProposal) ? noProposal.length : Number(Boolean(noProposal)), 0)
assert.equal(ok(await outsider.rpc('crm_project_open_enquiry', { p_project: quoteProject })), null)
assert.equal(ok(await owner.rpc('crm_can_close_enquiry_project', { p_enquiry: quoteEnquiry })), true)
ok(await moveScoping({ status: 'lost', lost_reason: 'Client delayed' }))
assert.equal((await scopingState()).status, 'lost')
assert.notEqual((await projectStatus()).status, 'closed')
ok(await moveScoping({ status: 'reopen', reschedule_on_reopen: false }))
assert.equal((await scopingState()).status, 'scoping')
assert.equal((await scopingState()).follow_up_on, null)
const exit = { p_project: quoteProject, p_enquiry: quoteEnquiry, p_status: 'closed', p_reason: 'Project closed before acceptance' }
assert.equal((await outsider.rpc('crm_close_project_and_lose_enquiry', exit)).error?.code, '42501')
assert.equal((await owner.rpc('crm_close_project_and_lose_enquiry', { ...exit, p_reason: '' })).error?.code, '22023')
assert.equal((await scopingState()).status, 'scoping')
ok(await owner.rpc('crm_close_project_and_lose_enquiry', exit))
assert.equal((await projectStatus()).status, 'closed')
assert.equal((await scopingState()).lost_reason, exit.p_reason)
assert.equal((await moveScoping({ status: 'reopen', reschedule_on_reopen: false })).error?.code, '22023')
ok(await owner.rpc('reopen_project', { p_project_id: quoteProject, p_reason: 'Scope discussions resumed' }))
ok(await moveScoping({ status: 'reopen', reschedule_on_reopen: false }))
ok(await moveScoping({ status: 'lost', lost_reason: 'No longer going ahead', close_linked_project: true }))
assert.equal((await scopingState()).status, 'lost')
assert.equal((await projectStatus()).status, 'closed')


const contactLead = await createQuoteEnquiry('Contact log pilot')
const currentContact = () => owner.from('crm_enquiries').select('status,updated_at,last_contact_outcome,follow_up_on,next_follow_up_action,follow_up_set_by_touchpoint_id').eq('id', contactLead).single().then(ok)
const log = async (api, p_outcome, p_follow_up, overrides = {}) => api.rpc('crm_log_contact', {
  p_enquiry: contactLead, p_expected: (await currentContact()).updated_at,
  p_outcome, p_follow_up, p_note: null, p_portfolio_url: null, p_next_date: null, p_next_action: null, ...overrides,
})
assert.equal((await log(outsider, 'no_answer', 'none')).error?.code, '42501')
ok(await log(owner, 'no_answer', 'none'))
assert.equal((await currentContact()).status, 'new')
assert.equal((await currentContact()).last_contact_outcome, 'no_answer')
assert.equal((await log(owner, 'callback_requested', 'schedule', { p_next_date: '2000-01-01', p_next_action: 'Call back' })).error?.code, '22023')
ok(await log(owner, 'callback_requested', 'schedule', { p_next_date: '2099-12-20', p_next_action: 'Call back' }))
assert.equal((await currentContact()).status, 'new')
assert.equal((await currentContact()).next_follow_up_action, 'Call back')
ok(await log(owner, 'portfolio_shared', 'keep', { p_portfolio_url: 'https://example.test/work', p_note: 'Shared by email' }))
assert.equal((await currentContact()).follow_up_on, '2099-12-20')
const sharedPortfolio = ok(await owner.from('crm_history').select('detail').eq('enquiry_id', contactLead)
  .eq('event', 'contact_logged').order('id', { ascending: false }).limit(1).single()).detail
assert.equal(sharedPortfolio.portfolioUrl, 'https://example.test/work')
assert.equal(sharedPortfolio.note, 'Shared by email')
ok(await log(owner, 'spoke', 'none'))
assert.equal((await currentContact()).follow_up_on, null)
assert.equal((await currentContact()).next_follow_up_action, null)

const contacts = () => owner.from('crm_history').select('id,detail,follow_up_state,superseded_at,superseded_by_touchpoint_id,completed_at')
  .eq('enquiry_id', contactLead).eq('event', 'contact_logged').order('id').then(ok)
const changeContact = async (touchpoint, p_change, p_data = {}, api = owner) => api.rpc('crm_change_touchpoint', {
  p_enquiry: contactLead, p_expected: (await currentContact()).updated_at, p_touchpoint: touchpoint, p_change, p_data,
})
const [firstContact, scheduledContact, keptContact, cancelledContact] = await contacts()
assert.equal(scheduledContact.follow_up_state, 'completed')
assert(scheduledContact.completed_at)
assert.equal(keptContact.follow_up_state, 'superseded')
assert.equal(keptContact.superseded_by_touchpoint_id, cancelledContact.id)
assert(keptContact.superseded_at)
assert.equal(cancelledContact.follow_up_state, 'current')
assert.equal((await currentContact()).follow_up_set_by_touchpoint_id, cancelledContact.id)
assert.equal((await changeContact(cancelledContact.id, 'delete', {}, outsider)).error?.code, '42501')
ok(await changeContact(scheduledContact.id, 'edit', { ...scheduledContact.detail, nextDate: '2099-12-16' }))
assert.equal((await currentContact()).follow_up_on, null)
ok(await changeContact(cancelledContact.id, 'delete'))
assert.equal((await currentContact()).follow_up_on, '2099-12-20')
assert.equal((await currentContact()).follow_up_set_by_touchpoint_id, keptContact.id)
ok(await changeContact(keptContact.id, 'edit', { ...keptContact.detail, followUp: 'schedule', nextDate: '2099-12-18' }))
assert.equal((await currentContact()).follow_up_on, '2099-12-18')

const editFollowUp = async (changes) => owner.rpc('crm_save_enquiry', {
  p_workspace: quoteWorkspace, p_id: contactLead, p_expected: (await currentContact()).updated_at,
  p_data: { name: 'Contact log pilot', status: 'contacted', ...changes },
})
ok(await editFollowUp({ follow_up_on: '2099-12-19', next_follow_up_action: 'Send details' }))
assert.equal((await currentContact()).follow_up_set_by_touchpoint_id, null)
assert.equal((await contacts()).find(({ id }) => id === keptContact.id).follow_up_state, 'superseded')
const manualFollowUp = ok(await owner.from('crm_history').select('detail').eq('enquiry_id', contactLead)
  .eq('event', 'follow_up_changed').order('id', { ascending: false }).limit(1).single())
assert.equal(manualFollowUp.detail.nextDate, '2099-12-19')
ok(await log(owner, 'spoke', 'none'))
const manualCancellation = (await contacts()).at(-1)
ok(await changeContact(manualCancellation.id, 'delete'))
assert.equal((await currentContact()).follow_up_on, null)
assert.equal((await currentContact()).follow_up_set_by_touchpoint_id, null)
ok(await log(owner, 'callback_requested', 'schedule', { p_next_date: '2099-12-18', p_next_action: 'Call back' }))
const lastBeforeLoss = (await contacts()).at(-1)
ok(await editFollowUp({ status: 'lost', lost_reason: 'Timing' }))
assert.equal((await currentContact()).follow_up_on, null)
assert.equal((await contacts()).find(({ id }) => id === lastBeforeLoss.id).follow_up_state, 'cleared')
ok(await editFollowUp({ status: 'reopen', reschedule_on_reopen: true, follow_up_on: '2099-12-21', next_follow_up_action: 'Reconfirm timing' }))
assert.equal((await currentContact()).follow_up_on, '2099-12-21')
assert.equal((await currentContact()).next_follow_up_action, 'Reconfirm timing')
ok(await changeContact(firstContact.id, 'delete'))
assert.equal((await currentContact()).follow_up_on, '2099-12-21')

const deliveredReminder = await deliverTestEmail(queuedReminder.id)
assert.match(deliveredReminder.subject, /^Reminder: Project brief V1/)
assert.equal(deliveredReminder.personalizations[0].to[0].email, fixture.people.junior.email)
assert(deliveredReminder.content[0].value.includes(pending.path))
assert((await timeline(owner)).rows.some((row) => row.type === 'reminder.sent'))
assert.equal((await owner.rpc('crm_remind_client', reminder)).error?.code, 'PT409')
ok(await outsider.rpc('respond_project_brief', { p_project_id: project, p_revision_id: pending.item_id, p_decision: 'agreed' }))
assert.equal((await waiting(owner)).some((item) => item.item_id === pending.item_id), false)
assert.equal(ok(await service.rpc('crm_reminder_is_current', { p_outbox: queuedReminder.id })), false)
assert((await timeline(owner, 'decisions')).rows.some((row) => row.type === 'brief.agreed'))
ok(await owner.rpc('assign_workspace_architect', { p_workspace_id: workspace, p_user_id: fixture.people.senior.userId, p_role: 'admin' }))
try {
  const studioFee = { amount: 1500.25, currency: 'GBP', milestones: '50% at appointment' }
  await ensureAcceptedProposal(owner, outsider, project, participant, memberApi, {
    proposalFields: { studioFee },
    onFirstShare: async () => {
      const stage = async () => ok(await owner.from('crm_enquiries').select('status').eq('id', enquiry).single()).status
      assert.equal(await stage(), 'proposal_sent')
      const draftSummary = ok(await owner.from('projects').select('id,name,project_proposals(project_id)').eq('id', project).single())
      const proposal = Array.isArray(draftSummary.project_proposals) ? draftSummary.project_proposals[0] : draftSummary.project_proposals
      assert.equal(proposal?.project_id, project)
      const viewerContext = ok(await outsider.rpc('crm_project_brief_enquiry', { p_project: project }))
      assert.equal(viewerContext, null)
      const duringProposal = await assignmentRecord(enquiry)
      const lostWhilePending = await save(owner, { ...duringProposal, status: 'lost', lost_reason: 'Paused' }, enquiry, duringProposal.updated_at)
      assert.match(lostWhilePending.error?.message ?? '', /Return the proposal to draft/)
      assert.equal((await owner.rpc('crm_close_project_and_lose_enquiry', {
        p_project: project, p_enquiry: enquiry, p_status: 'closed', p_reason: 'Paused',
      })).error?.code, '22023')
      const viewed = ok(await outsider.rpc('get_project_proposal', { p_project_id: project }))
      const first = viewed.currentRevisionId
      assert.deepEqual(ok(await outsider.rpc('get_proposal_revision', { p_revision_id: first })).document.studioFee, studioFee)
      assert.equal(ok(await owner.rpc('lign_project_ready_for_design', { p_project_id: project })), false)
      ok(await outsider.rpc('respond_project_proposal', {
        p_project_id: project, p_revision_id: first, p_decision: 'changes_requested', p_note: 'Confirm the payment date',
      }))
      assert.equal(await stage(), 'scoping')
      assert.equal(ok(await owner.rpc('lign_project_ready_for_design', { p_project_id: project })), false)
      const transition = async (action) => {
        const state = ok(await owner.rpc('get_project_proposal', { p_project_id: project }))
        const api = action === 'request_acceptance' ? memberApi : owner
        return ok(await api.rpc('transition_project_proposal', {
          p_project_id: project, p_expected_version: state.working.edit_version, p_action: action,
        }))
      }
      await transition('submit')
      assert.equal(await stage(), 'scoping')
      await transition('request_acceptance')
      assert.equal(await stage(), 'proposal_sent')
      await transition('return_to_draft')
      assert.equal(await stage(), 'scoping')
      const returns = ok(await owner.from('crm_history').select('detail').eq('enquiry_id', enquiry)
        .eq('event', 'proposal_returned_to_scoping').order('id'))
      assert.deepEqual(returns.map(({ detail }) => detail.reason), ['Client requested changes', 'Proposal returned to draft'])
      await transition('submit')
      await transition('request_acceptance')
      assert.equal(await stage(), 'proposal_sent')
      assert.equal((await outsider.rpc('respond_project_proposal', {
        p_project_id: project, p_revision_id: first, p_decision: 'accepted',
      })).error?.code, 'PT409')
    },
  })
} finally {
  ok(await owner.rpc('assign_workspace_architect', { p_workspace_id: workspace, p_user_id: fixture.people.senior.userId, p_role: 'member' }))
}
assert((await timeline(owner, 'decisions')).rows.some((row) => row.type === 'proposal.accepted' && row.label === 'Design proposal V3'))
assert.equal(ok(await owner.rpc('lign_project_ready_for_design', { p_project_id: project })), true)
const wonAfterAcceptance = ok(await owner.from('crm_enquiries').select('status,closed_at,follow_up_on').eq('id', enquiry).single())
assert.equal(wonAfterAcceptance.status, 'won')
assert(wonAfterAcceptance.closed_at)
assert.equal(wonAfterAcceptance.follow_up_on, null)
const cleared = ok(await owner.from('crm_history').select('detail').eq('enquiry_id', enquiry).eq('event', 'follow_up_cleared').single())
assert.equal(cleared.detail.previousDate, enquiryData.follow_up_on)

const duplicateContact = await owner.rpc('crm_change_contact', { p_client: clientId, p_contact: null, p_action: 'save',
  p_data: { name: 'Duplicate', email: fixture.people.junior.email.toUpperCase() } })
assert.equal(duplicateContact.error?.code, 'PT409')
assert.equal(JSON.parse(duplicateContact.error.details).contactId, activeContact.id)
const unrelated = ok(await owner.rpc('create_project_with_client', {
  p_workspace_id: workspace, p_name: 'Unrelated guest project', p_code: 'UGP',
}))[0].out_project_id
ok(await owner.rpc('add_project_participant', {
  p_project_id: unrelated, p_workspace_member_id: null, p_stakeholder_id: guest, p_role: 'reviewer',
}))
ok(await owner.rpc('crm_change_contact', { p_client: clientId, p_contact: activeContact.id, p_action: 'remove', p_data: {} }))
assert.equal(ok(await outsider.from('project_directory').select('id').eq('id', unrelated)).length, 1)
assert.equal(ok(await outsider.from('project_directory').select('id').eq('id', project)).length, 0)
assert((await timeline(owner)).rows.some((row) => row.type === 'access.removed'))
assert((await outsider.storage.from('crm-references').createSignedUrl(reservation.path, 60)).error)
assert.ok(ok(await owner.rpc('crm_save_client', {
  p_workspace: workspace, p_id: null, p_data: { kind: 'individual', name: 'Direct client' },
})))

const enquiryRequest = randomUUID()
const manualData = { name: 'Manual prospect', source: 'walk_in', project_type: 'architecture', estimated_value: '12500.25' }
const createEnquiry = (actor, data, request = randomUUID()) =>
  actor.rpc('crm_create_enquiry', { p_org: org, p_data: data, p_request: request })
const pastFollowUp = await createEnquiry(owner, { ...manualData, follow_up_on: '2000-01-01' })
assert.equal(pastFollowUp.error?.code, '22023')
assert.match(pastFollowUp.error.message, /today or a future date/)
const manualId = ok(await createEnquiry(owner, { ...manualData, follow_up_on: '2099-12-30' }, enquiryRequest))
assert.equal(ok(await createEnquiry(owner, manualData, enquiryRequest)), manualId)
const manual = ok(await owner.from('crm_enquiries').select('*').eq('id', manualId).single())
assert.equal(manual.title, 'Manual prospect')
assert.equal(manual.status, 'new')
assert.equal(manual.follow_up_on, '2099-12-30')
assert.equal(manual.source, 'walk_in')
assert.equal(manual.workspace_id, null)
assert.equal(manual.assigned_user_id, fixture.people.owner.userId)
assert.equal(manual.assigned_member_id, null)
assert.equal(manual.client_id, null)
assert.equal(manual.currency, 'USD')
assert.equal(Number(manual.estimated_value), 12500.25)
assert.equal(manual.project_type, 'architecture')
const whatsapp = ok(await createEnquiry(owner, { name: 'WhatsApp contact', title: 'WhatsApp enquiry', source: 'whatsapp' }))
const legacyResults = ok(await owner.rpc('crm_list', {
  p_org: org, p_workspace: null, p_tab: 'enquiries', p_search: 'WhatsApp enquiry', p_status: 'new',
  p_assignee: '', p_due: null, p_page: 0,
}))
assert(legacyResults.rows.some(({ id }) => id === whatsapp))
const whatsappResults = ok(await owner.rpc('crm_list_filtered', {
  p_org: org, p_workspace: null, p_tab: 'enquiries', p_search: '', p_status: 'new',
  p_assignee: 'me', p_due: null, p_page: 0, p_sources: ['whatsapp'],
}))
assert.deepEqual(whatsappResults.rows.map(({ id }) => id), [whatsapp])
assert.equal((await createEnquiry(outsider, manualData)).error?.code, '42501')
assert.equal((await createEnquiry(owner, { ...manualData, project_type: 'unavailable' })).error?.code, '22023')
const incompleteName = await createEnquiry(owner, { ...manualData, name: 'abc' })
assert.equal(incompleteName.error?.code, '22023')
assert.match(incompleteName.error?.message ?? '', /Enter a full name/)
assert.equal((await createEnquiry(owner, { ...manualData, email: 'invalid-email' })).error?.code, '22023')
assert.equal((await createEnquiry(owner, { ...manualData, phone: '123' })).error?.code, '22023')
const mononymId = ok(await createEnquiry(owner, {
  ...manualData, name: '李', title: 'Garden enquiry from Li', phone: '+1 212 555 0123 ext. 7',
}))
assert.equal(ok(await owner.from('crm_enquiries').select('name').eq('id', mononymId).single()).name, '李')

const peopleForEnquiry = ok(await owner.rpc('crm_enquiry_people', { p_org: org, p_search: 'RIVERSIDE', p_client: null }))
assert(peopleForEnquiry.clients.some((row) => row.id === clientId))
assert(peopleForEnquiry.contacts.some((row) => row.clientId === clientId))
const linkedContact = clientDetails.contacts.find((person) => person.email === 'riverside@example.com')
const linkedEnquiryId = ok(await createEnquiry(owner, { ...manualData, client_id: clientId, contact_id: linkedContact.id, workspace_id: workspace }))
const linkedRecord = ok(await owner.from('crm_enquiries').select('name,email,contact_id,workspace_id').eq('id', linkedEnquiryId).single())
assert.deepEqual(linkedRecord, { name: linkedContact.name, email: linkedContact.email, contact_id: linkedContact.id, workspace_id: workspace })

const linkedAgain = ok(await createEnquiry(owner, { client_id: clientId, location: '9 River Lane', project_type: 'architecture' }))
assert.equal((await assignmentRecord(linkedAgain)).title, 'Riverside Ltd')
const companyEnquiries = ok(await owner.rpc('crm_client_details', { p_client: clientId })).enquiries
assert.match(companyEnquiries.find(({ id }) => id === linkedAgain).name, /^Riverside Ltd · 9 River Lane · Architecture$/)
assert.notEqual(companyEnquiries.find(({ id }) => id === linkedEnquiryId).name, companyEnquiries.find(({ id }) => id === linkedAgain).name)
const companyActivity = ok(await owner.rpc('crm_client_timeline', { p_client: clientId, p_filter: 'all', p_page: 0 }))
assert(companyActivity.rows.some(({ key, label }) => key === linkedAgain && label === 'Riverside Ltd · 9 River Lane · Architecture'))

const copyClient = ok(await owner.rpc('crm_save_client', {
  p_workspace: null, p_id: null, p_data: { organization_id: org, kind: 'company', name: 'Riverside copy', email: 'RIVERSIDE@example.com' },
}))
const copyDetails = ok(await owner.rpc('crm_client_details', { p_client: copyClient }))
assert.equal(copyDetails.contacts[0].id, clientDetails.contacts.find((person) => person.email === 'riverside@example.com').id)
assert((await memberApi.rpc('crm_manage_record', { p_org: org, p_kind: 'client', p_id: copyClient, p_action: 'merge', p_target: converted.client_id })).error)
ok(await owner.rpc('crm_manage_record', { p_org: org, p_kind: 'client', p_id: copyClient, p_action: 'merge', p_target: converted.client_id }))
assert.equal(ok(await owner.rpc('crm_client_details', { p_client: copyClient })), null)
assert((await owner.rpc('crm_save_client', {
  p_workspace: workspace, p_id: null, p_data: { kind: 'company', name: 'riverside ltd' },
})).error?.details === 'client_name')
const notifications = ok(await service.from('notifications').select('recipient_profile_id,event_type').eq('subject_id', repeated))
assert(notifications.some((row) => row.event_type === 'crm.enquiry_assigned' && row.recipient_profile_id === fixture.people.senior.userId))
const settings = (channel, action) => owner.rpc('crm_manage_intake', { p_workspace: workspace, p_channel: channel, p_action: action }).then(ok)
assert.equal((await settings('form', 'status')).enabled, false)
const web = await settings('webhook', 'rotate')
const form = await settings('form', 'rotate')
assert.equal(form.firstPublished, true)
assert.equal((await settings('webhook', 'status')).token, null)
assert((await owner.from('crm_intake_links').select('*')).error)

// Exercise the same Edge handler under Node against the local Supabase database.
const source = readFileSync(new URL('../../supabase/functions/crm-intake/index.ts', import.meta.url), 'utf8')
const intakeSource = source.replace(/npm:@supabase\/supabase-js@[\d.]+/,
  pathToFileURL(require.resolve('@supabase/supabase-js')).href).replace(/npm:libphonenumber-js@[\d.]+\/max/,
  pathToFileURL(require.resolve('libphonenumber-js/max')).href)
const { code } = await require('esbuild').transform(intakeSource, { loader: 'ts', format: 'esm' })
let handler
globalThis.Deno = {
  serve: (fn) => { handler = fn },
  env: { get: (name) => ({ SUPABASE_URL: config.API_URL, SUPABASE_SERVICE_ROLE_KEY: config.SERVICE_ROLE_KEY })[name] },
}
await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
delete globalThis.Deno.serve
const submitWebhook = (token, idempotency) => handler(new Request(config.API_URL + '/functions/v1/crm-intake/webhook', {
  method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': idempotency },
  body: JSON.stringify({ name: 'Web lead', email: 'web@example.com', requirements: 'New studio', source: 'Studio website', workspace_id: foreignWorkspace, status: 'converted' }),
}))
const submission = randomUUID()
const sent = await submitWebhook(web.token, submission)
assert.equal(sent.status, 200)
const first = await sent.json()
assert.deepEqual(await (await submitWebhook(web.token, submission)).json(), first)
const saved = ok(await owner.from('crm_enquiries').select('workspace_id,status,source').eq('id', first.enquiryId).single())
assert.deepEqual(saved, { workspace_id: workspace, status: 'new', source: 'other' })
await setModule(false, 'all_members')
assert.equal((await submitWebhook(web.token, randomUUID())).status, 403)
await setModule(true, 'all_members')
assert.equal((await submitWebhook(web.token, randomUUID())).status, 200)
await settings('webhook', 'revoke')
assert.equal((await submitWebhook(web.token, randomUUID())).status, 403)

const soloForm = ok(await owner.rpc('crm_manage_intake', {
  p_workspace: soloWorkspace, p_channel: 'form', p_action: 'rotate',
}))
ok(await owner.rpc('crm_save_website_form_settings', {
  p_workspace: soloWorkspace, p_patch: { destination: null, emailAssignee: true, emailLeadership: false },
}))
const soloSubmissionId = randomUUID()
const soloSubmission = await handler(new Request(config.API_URL + '/functions/v1/crm-intake', {
  method: 'POST', body: JSON.stringify({ token: soloForm.token, submissionId: soloSubmissionId,
    name: 'Solo website lead', email: 'solo@example.test' }),
}))
assert.equal(soloSubmission.status, 200)
const soloWebsiteId = ok(await owner.from('crm_enquiries').select('id').eq('intake_id', soloSubmissionId).single()).id
const soloWebsiteRecord = await assignmentRecord(soloWebsiteId)
assert.equal(soloWebsiteRecord.workspace_id, null)
assert.equal(soloWebsiteRecord.assigned_user_id, ownerId)
const soloNotices = ok(await service.from('email_outbox').select('to_email').eq('payload->>enquiry_id', soloWebsiteId))
assert.deepEqual(soloNotices.map(({ to_email }) => to_email), [fixture.people.owner.email])
ok(await service.from('organization_members').insert({
  organization_id: soloOrg, user_id: seniorId, role: 'member', status: 'active', activated_at: new Date().toISOString(),
}))
assert.equal((await assignmentOptions(soloOrg)).soleAssigneeId, null)
const queuedAfterJoin = ok(await owner.rpc('crm_create_enquiry', {
  p_org: soloOrg, p_request: randomUUID(), p_data: { name: 'Now a team', title: 'Now a team', assigned_user_id: null },
}))
assert.equal((await assignmentRecord(queuedAfterJoin)).assigned_user_id, null)
ok(await service.from('organization_members').delete().eq('organization_id', soloOrg).eq('user_id', seniorId))
assert.equal((await assignmentRecord(queuedAfterJoin)).assigned_user_id, ownerId)

const liveOptions = ok(await anon.rpc('crm_public_website_form', { p_token: form.token }))
assert.equal(liveOptions.fields.phone, true)
assert.equal(liveOptions.studioName, ok(await owner.from('organizations').select('name').eq('id', org).single()).name)
const publicWebsite = 'https://studio.example.test'
const studioSettings = ok(await service.from('organizations').select('settings').eq('id', org).single()).settings
ok(await service.from('organizations').update({ settings: { ...studioSettings, website: publicWebsite } }).eq('id', org))
assert.equal((await settings('form', 'pause')).enabled, false)
assert.equal(ok(await anon.rpc('crm_public_website_form', { p_token: form.token })), null)
const pausedForm = ok(await anon.rpc('crm_public_website_form_state', { p_token: form.token }))
assert.deepEqual(pausedForm, { status: 'paused', studioName: liveOptions.studioName, logoPath: liveOptions.logoPath, website: publicWebsite })
assert.equal(ok(await anon.rpc('crm_public_website_form_state', { p_token: '0'.repeat(64) })), null)
const pausedSettings = ok(await owner.rpc('crm_website_form_settings_for_studio', { p_org: org }))
assert.equal(pausedSettings.paused, true)
assert.equal(pausedSettings.token, null)
assert.equal((await settings('form', 'resume')).token, form.token)
assert.equal((await settings('form', 'resume')).firstPublished, undefined)
assert.equal('destination' in liveOptions.fields, false)
assert.equal(ok(await outsider.rpc('crm_website_form_settings_for_studio', { p_org: org })), null)
const patchForm = (p_patch) => owner.rpc('crm_save_website_form_settings', { p_workspace: workspace, p_patch })
assert.equal((await patchForm({ destination: foreignWorkspace })).error?.code, '42501')
assert.equal((await patchForm({ name: false })).error?.code, '22023')
const assignee = ok(await owner.rpc('assign_workspace_architect', {
  p_workspace_id: second, p_user_id: fixture.people.senior.userId, p_role: 'member',
}))
ok(await patchForm({ phone: false, message: false, destination: second, assignee, emailAssignee: true, emailLeadership: false }))
const submitForm = (id, fields) => handler(new Request(config.API_URL + '/functions/v1/crm-intake', {
  method: 'POST', body: JSON.stringify({ token: form.token, submissionId: id, ...fields }),
}))
const configuredId = randomUUID()
const configuredFields = { name: 'Configured form lead', email: 'configured@example.test', phone: '1234', requirements: 'Hidden',
  projectType: Object.keys(liveOptions.disciplines)[0], location: 'Bengaluru' }
assert.equal((await submitForm(configuredId, configuredFields)).status, 200)
const routed = ok(await owner.from('crm_enquiries')
  .select('id,workspace_id,assigned_member_id,phone,requirements,project_type,intake_project_type,intake_location,follow_up_on').eq('intake_id', configuredId).single())
const expectedWebsiteFollowUp = new Date()
let workingDays = 0
while (workingDays < 2) {
  expectedWebsiteFollowUp.setUTCDate(expectedWebsiteFollowUp.getUTCDate() + 1)
  if (![0, 6].includes(expectedWebsiteFollowUp.getUTCDay())) workingDays++
}
assert.equal(routed.follow_up_on, expectedWebsiteFollowUp.toISOString().slice(0, 10))
assert.equal(routed.workspace_id, second)
assert.equal(routed.assigned_member_id, assignee)
assert.equal(routed.phone, null)
assert.equal(routed.requirements, '')
assert.equal(routed.intake_location, 'Bengaluru')
assert.equal(routed.intake_project_type, liveOptions.disciplines[configuredFields.projectType])
assert.equal(routed.project_type, configuredFields.projectType)
const notices = ok(await service.from('email_outbox').select('id,to_email').eq('template', 'crm_website_enquiry').eq('payload->>enquiry_id', routed.id))
assert.deepEqual(notices.map((notice) => notice.to_email), [fixture.people.senior.email])
const deliveredNotice = await deliverTestEmail(notices[0].id)
assert.equal(deliveredNotice.subject, 'New enquiry from your website')
assert(deliveredNotice.content[0].value.includes('/crm/enquiries/' + routed.id))
assert(!deliveredNotice.content[0].value.includes(configuredFields.email))
ok(await patchForm({ destination: null, emailAssignee: false }))
assert.equal((await submitForm(configuredId, configuredFields)).status, 200)
assert.equal(ok(await owner.from('crm_enquiries').select('id').eq('intake_id', configuredId)).length, 1)
const unroutedId = randomUUID()
assert.equal((await submitForm(unroutedId, { name: 'Unassigned form lead', email: 'unassigned@example.test' })).status, 200)
assert.deepEqual(ok(await owner.from('crm_enquiries').select('workspace_id,assigned_member_id').eq('intake_id', unroutedId).single()),
  { workspace_id: null, assigned_member_id: null })
assert.equal((await submitForm(randomUUID(), { name: 'Missing email', phone: '123456' })).status, 400)
ok(await patchForm({ phone: true, message: true, destination: workspace, emailLeadership: true }))
const invalidFormPhone = await submitForm(randomUUID(), { name: 'Invalid phone', email: 'invalidphone@example.test', phone: '+914321' })
assert.equal(invalidFormPhone.status, 400)
assert.match((await invalidFormPhone.json()).message, /valid phone number/)
assert.equal((await submitForm(randomUUID(), { ...configuredFields, phone: 'abc' })).status, 400)

const searchFixture = ok(await save(owner, {
  name: 'Search fixture', email: 'qa.visitor@example.test', phone: '+1 (415) 555-9999', requirements: 'Café fit-out',
}))
for (const p_search of ['qa.visitor', '9999', '4155559999', 'fit-out', 'fit out']) {
  const results = ok(await owner.rpc('crm_list', {
    p_org: org, p_workspace: workspace, p_tab: 'enquiries', p_search, p_status: 'new', p_assignee: '', p_due: null, p_page: 0,
  }))
  assert(results.rows.some(({ id }) => id === searchFixture), 'Could not find enquiry using ' + p_search)
}

const legacyPhoneData = { name: 'Legacy phone fixture', phone: '9876512345', estimated_value: '1000', currency: 'USD' }
const legacyPhoneEnquiry = ok(await save(owner, legacyPhoneData))
const enquiryPhoneSearch = (p_search) => owner.rpc('crm_list', {
  p_org: org, p_workspace: workspace, p_tab: 'enquiries', p_search, p_status: 'new', p_assignee: '', p_due: null, p_page: 0,
}).then(ok)
for (const query of ['+91', '+91 98765', '+91 98765 12345', '919876512345', '98765']) {
  assert((await enquiryPhoneSearch(query)).rows.some(({ id }) => id === legacyPhoneEnquiry), 'Missing legacy phone for ' + query)
}
assert(!(await enquiryPhoneSearch('+1 98765')).rows.some(({ id }) => id === legacyPhoneEnquiry))
const legacyRecord = () => owner.from('crm_enquiries').select('phone,updated_at').eq('id', legacyPhoneEnquiry).single().then(ok)
assert.equal((await legacyRecord()).phone, legacyPhoneData.phone)
const editedData = { ...legacyPhoneData, title: 'Renamed phone fixture', estimated_value: '1234.56' }
ok(await save(owner, editedData, legacyPhoneEnquiry, (await legacyRecord()).updated_at))
ok(await save(owner, editedData, legacyPhoneEnquiry, (await legacyRecord()).updated_at))
const audit = ok(await owner.from('crm_history').select('detail').eq('enquiry_id', legacyPhoneEnquiry)
  .eq('event', 'details_edited').single())
assert.deepEqual(audit.detail.changes, [
  { field: 'title', before: 'Legacy phone fixture', after: 'Renamed phone fixture' },
  { field: 'estimated_value', before: { amount: 1000, currency: 'USD' }, after: { amount: 1234.56, currency: 'USD' } },
])
ok(await save(owner, { ...legacyPhoneData, estimated_value: '1234.56' }, legacyPhoneEnquiry, (await legacyRecord()).updated_at))
assert.equal((await assignmentRecord(legacyPhoneEnquiry)).title, 'Renamed phone fixture')

const clientCreationOrg = await createOrg()
const clientCreationWorkspace = await createWorkspace(clientCreationOrg, 'Client creation tests')
const createClientRecord = (p_data, options = {}) => owner.rpc('crm_create_client', {
  p_org: clientCreationOrg, p_workspace: clientCreationWorkspace, p_data, ...options,
})
const bareCompany = ok(await createClientRecord({ name: 'Test Studio Pvt. Ltd.', kind: 'company' }))
assert.equal(ok(await owner.rpc('crm_client_details', { p_client: bareCompany })).contacts.length, 0)
const nameDuplicate = ok(await owner.rpc('crm_client_duplicate', {
  p_org: clientCreationOrg, p_name: 'TEST-STUDIO', p_email: '',
}))
assert.equal(nameDuplicate.kind, 'name')
assert.equal(nameDuplicate.clientId, bareCompany)
assert.equal(nameDuplicate.contactCount, 0)
const individual = ok(await createClientRecord({ name: 'Test Person', kind: 'individual', email: '   TEST.PERSON@EXAMPLE.COM   ' }))
const primary = ok(await owner.rpc('crm_client_details', { p_client: individual })).contacts[0]
assert.equal(primary.name, 'Test Person')
assert.equal(primary.email, 'test.person@example.com')
assert.equal(primary.is_primary, true)
const contactDuplicate = ok(await owner.rpc('crm_client_duplicate', {
  p_org: clientCreationOrg, p_name: 'TEST-STUDIO', p_email: 'TEST.PERSON@EXAMPLE.COM',
}))
assert.equal(contactDuplicate.kind, 'email')
assert.equal(contactDuplicate.clientId, individual)
assert.equal(contactDuplicate.contactId, primary.id)
assert.equal((await outsider.rpc('crm_client_duplicate', {
  p_org: clientCreationOrg, p_name: 'TEST-STUDIO', p_email: primary.email,
})).error?.code, '42501')
assert.equal((await createClientRecord({ name: 'Invalid email client', kind: 'company', email: 'wrong' })).error?.code, '22023')

const firstLinkEnquiry = ok(await owner.rpc('crm_save_enquiry', { p_workspace: clientCreationWorkspace, p_id: null, p_data: { name: 'Atomic enquiry' } }))
const firstLinkVersion = ok(await owner.from('crm_enquiries').select('updated_at').eq('id', firstLinkEnquiry).single()).updated_at
assert.equal((await createClientRecord({ name: 'Failed atomic client', kind: 'company' }, {
  p_enquiry: firstLinkEnquiry, p_enquiry_expected: '2000-01-01T00:00:00Z',
})).error?.code, 'PT409')
assert.equal(ok(await owner.from('crm_clients').select('id').eq('organization_id', clientCreationOrg).eq('name', 'Failed atomic client')).length, 0)
const atomicClient = ok(await createClientRecord({ name: 'Linked company', kind: 'company', contact_name: 'Primary designer' }, {
  p_enquiry: firstLinkEnquiry, p_enquiry_expected: firstLinkVersion,
}))
assert.equal(ok(await owner.from('crm_enquiries').select('client_id').eq('id', firstLinkEnquiry).single()).client_id, atomicClient)
assert.equal(ok(await owner.from('crm_clients').select('created_manually').eq('id', atomicClient).single()).created_manually, false)
assert.equal(ok(await owner.rpc('crm_client_details', { p_client: atomicClient })).contacts[0].name, 'Primary designer')

assert.equal(ok(await owner.rpc('crm_add_invite_contact', {
  p_org: clientCreationOrg, p_client: bareCompany, p_data: {}, p_existing_contact: primary.id,
})), primary.email)
assert.equal(ok(await owner.rpc('crm_client_details', { p_client: bareCompany })).contacts[0].is_primary, true)
const emptyDestination = ok(await createClientRecord({ name: 'Empty merge destination', kind: 'company' }))
ok(await owner.rpc('crm_manage_record', { p_org: clientCreationOrg, p_kind: 'client', p_id: atomicClient, p_action: 'merge', p_target: emptyDestination }))
assert.equal(ok(await owner.rpc('crm_client_details', { p_client: emptyDestination })).contacts[0].is_primary, true)

if (process.env.PLAYWRIGHT_MODULE) {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE)
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH })
  const publicContext = await browser.newContext({ viewport: { width: 820, height: 1000 } })
  const studioContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Asia/Kolkata' })
  const base = 'http://127.0.0.1:5179'
  for (const context of [publicContext, studioContext]) {
    await context.route('**/*', (route) => new URL(route.request().url()).hostname.endsWith('supabase.co') ? route.abort() : route.continue())
    await context.route(config.API_URL + '/functions/v1/crm-intake', async (route) => {
      const response = await handler(new Request(route.request().url(), {
        method: route.request().method(), headers: route.request().headers(), body: route.request().postData() ?? undefined,
      }))
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
    })
  }
  const page = await studioContext.newPage()
  const landing = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' })
    response.end('<iframe title="Project enquiry" src="' + base + '/enquire/' + form.token + '?embed=1" width="720" height="740"></iframe>')
  })
  landing.listen(0, '127.0.0.1')
  await once(landing, 'listening')
  try {
    const browserPresetId = ok(await savePreset(owner, {
      ...presetTerms, name: 'Browser discovery template', kind: 'template', title: 'Survey quote', next_step: 'Book the visit',
    }, quoteOrg))
    const quoteBrowserEnquiry = await createQuoteEnquiry('Browser quote pilot')
    const quoteContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    await quoteContext.route('**/*', (route) => new URL(route.request().url()).hostname.endsWith('supabase.co') ? route.abort() : route.continue())
    const quotePage = await quoteContext.newPage()
    await signInLocal(quotePage, base, fixture.people.owner.email, fixture.password)
    await quotePage.goto(base + '/crm/enquiries/' + quoteBrowserEnquiry + '?org=' + quoteOrg)
    const enquiryDrawer = quotePage.getByRole('dialog', { name: 'Riverside Ltd', exact: true })
    await enquiryDrawer.getByRole('button', { name: 'Enquiry actions', exact: true }).click()
    await quotePage.getByRole('menuitem', { name: 'Prepare discovery quote', exact: true }).click()
    const composer = quotePage.getByRole('dialog', { name: 'Discovery quote', exact: true })
    assert.equal(await composer.getByLabel('Quote title', { exact: true }).inputValue(), 'Discovery quote')
    await composer.getByRole('button', { name: 'Start from', exact: true }).click()
    await quotePage.getByRole('option', { name: 'Browser discovery template' }).click()
    assert.equal(await composer.getByLabel('Quote title', { exact: true }).inputValue(), 'Survey quote')
    assert.equal(await composer.getByLabel('Work', { exact: true }).inputValue(), presetTerms.work)
    await composer.getByLabel('Work', { exact: true }).fill('Take site measurements')
    await composer.getByLabel('What the client receives').fill('Site notes')
    await composer.getByLabel('Discovery fee').fill('99.25')
    await composer.getByLabel('Timing', { exact: true }).fill('This week')
    await composer.getByLabel('What happens after acceptance').fill('Book the visit')
    ok(await savePreset(owner, {
      ...presetTerms, name: 'Browser discovery template', kind: 'template', title: 'Updated survey quote', next_step: 'Book the visit',
    }, quoteOrg, browserPresetId, 1))
    await composer.getByRole('button', { name: 'Preview quote' }).click()
    await composer.getByRole('button', { name: 'Keep these terms' }).click()
    assert.equal(await composer.getByLabel('Quote title', { exact: true }).inputValue(), 'Survey quote')
    await composer.getByRole('button', { name: 'Preview quote' }).click()
    const preview = quotePage.getByRole('dialog', { name: 'Preview discovery quote' })
    await preview.getByText('Site notes', { exact: true }).waitFor()
    await preview.getByRole('button', { name: 'Send quote', exact: true }).click()
    await quotePage.getByText('Discovery quote queued for email', { exact: true }).waitFor()
    const sentQuote = ok(await owner.rpc('crm_discovery_quote_list', { p_enquiry: quoteBrowserEnquiry }))[0]
    assert.equal(sentQuote.preset_name, 'Browser discovery template')
    const browserJob = await quoteJob(sentQuote.id)
    const sentQuoteToken = browserJob.payload.token
    await deliverTestEmail(browserJob.id)
    const recipientPage = await publicContext.newPage()
    await recipientPage.goto(base + '/discovery-quote#quote=' + sentQuoteToken)
    await recipientPage.getByText('Site notes', { exact: true }).waitFor()
    await recipientPage.getByRole('checkbox', { name: 'I accept the discovery work and fee listed above.' }).check()
    await recipientPage.getByRole('button', { name: 'Accept quote' }).click()
    await recipientPage.getByRole('status').filter({ hasText: 'You accepted this discovery quote' }).waitFor()
    await quotePage.reload()
    await enquiryDrawer.getByRole('button', { name: /^Quote accepted/ }).waitFor()
    await quotePage.getByRole('button', { name: 'Start project brief', exact: true }).waitFor()
    await quotePage.setViewportSize({ width: 820, height: 820 })
    await enquiryDrawer.getByRole('tab', { name: 'Details', exact: true }).click()
    const contactCard = enquiryDrawer.getByRole('region', { name: 'Contact', exact: true })
    await enquiryDrawer.getByRole('region', { name: 'Project', exact: true })
      .getByRole('button', { name: 'Add reference', exact: true }).waitFor()
    const visibleContact = await contactCard.evaluate((card) => {
      const link = card.querySelector('a[href^="mailto:"]')
      return link !== null && link.getBoundingClientRect().bottom <= card.getBoundingClientRect().bottom
    })
    assert.equal(visibleContact, true, 'Drawer must show the contact email without clipping')
    const action = enquiryDrawer.getByRole('button', { name: 'Start project brief', exact: true })
    const footerTop = (await action.boundingBox()).y
    await enquiryDrawer.getByRole('button', { name: 'Edit assignee', exact: true }).scrollIntoViewIfNeeded()
    assert.equal((await action.boundingBox()).y, footerTop, 'Primary action stays fixed when the drawer body scrolls')
    assert.equal(Math.round((await enquiryDrawer.boundingBox()).width), 560)
    await enquiryDrawer.getByRole('button', { name: 'Stage', exact: true }).click()
    await enquiryDrawer.getByRole('option', { name: 'Won', exact: true }).click()
    const wonPrompt = quotePage.getByRole('dialog', { name: 'Record acceptance outside LIGN', exact: true })
    await wonPrompt.getByLabel('Acceptance details', { exact: true }).waitFor()
    assert(await wonPrompt.getByRole('button', { name: 'Record as won', exact: true }).isDisabled())
    await wonPrompt.getByRole('button', { name: 'Close', exact: true }).first().click()
    await enquiryDrawer.getByRole('button', { name: 'Open full page', exact: true }).click()
    await quotePage.waitForURL((address) => address.searchParams.get('layout') === 'full')
    await quotePage.getByRole('heading', { name: 'Riverside Ltd', exact: true }).waitFor()
    await quotePage.getByRole('tab', { name: 'Activity', exact: true }).click()
    await quotePage.getByRole('button', { name: 'Add note', exact: true }).click()
    const note = quotePage.getByRole('dialog', { name: 'Add note', exact: true })
    await note.getByLabel('Note', { exact: true }).fill('Keep the access hatch clear.')
    await note.getByRole('button', { name: 'Save note', exact: true }).click()
    await quotePage.getByRole('region', { name: 'Enquiry timeline' }).getByText('Keep the access hatch clear.', { exact: true }).waitFor()
    await quotePage.getByRole('button', { name: 'Enquiries', exact: true }).click()
    await quotePage.waitForURL((address) => address.pathname === '/crm/enquiries' && !address.searchParams.has('layout'))

    await recipientPage.close()
    await quoteContext.close()
    const prospect = await publicContext.newPage()
    await prospect.goto('http://127.0.0.1:' + landing.address().port)
    const embedded = prospect.frameLocator('iframe')
    await embedded.getByLabel('Name', { exact: true }).fill('Embedded prospect')
    await embedded.getByLabel('Email').fill('embedded@example.com')
    await embedded.getByRole('button', { name: 'Project type', exact: true }).click()
    await embedded.getByRole('option', { name: 'Landscape design', exact: true }).click()
    await embedded.getByLabel('Budget range').fill('25k–30k')
    await embedded.getByLabel('Message', { exact: true }).fill('A landscape plan')
    await embedded.getByLabel('Project location', { exact: true }).fill('Indiranagar, Bengaluru')
    await embedded.getByRole('button', { name: 'Send enquiry' }).click()
    await embedded.getByRole('heading', { name: 'Enquiry received' }).waitFor()
    // Model an enquiry submitted before stable discipline IDs were saved.
    ok(await service.from('crm_enquiries').update({ project_type: null, estimated_value: 25000, currency: 'GBP' })
      .eq('organization_id', org).eq('email', 'embedded@example.com'))
    await page.bringToFront()
    await signInLocal(page, base, fixture.people.owner.email, fixture.password)
    await page.goto(base + '/crm/enquiries/' + contactedEntry + '?org=' + org)
    const pickupDrawer = page.getByRole('dialog', { name: 'Pick up by contact', exact: true })
    await pickupDrawer.getByText(/picked up this enquiry$/).waitFor()
    await pickupDrawer.getByText(/reassigned from .+ to .+/).waitFor()
    await pickupDrawer.getByText(/returned this to the team queue$/).waitFor()
    const localTime = pickupDrawer.locator('time[datetime^="2026-01-01T23:45"]')
    assert.equal(await localTime.innerText(), '5:15 AM')
    await page.goto(base + '/crm/enquiries?org=' + soloOrg)
    await page.getByRole('button', { name: 'Filter', exact: true }).click()
    await page.getByRole('radio', { name: 'Anyone', exact: true }).waitFor()
    assert.equal(await page.getByText('Unassigned', { exact: true }).count(), 0)
    await page.keyboard.press('Escape')
    await page.goto(base + '/crm/clients?org=' + otherOrg)
    await page.getByRole('heading', { name: 'No clients yet', exact: true }).waitFor()
    assert.equal(await page.locator('.management-heading .page-summary').count(), 0)
    assert.equal(await page.getByRole('button', { name: 'New client', exact: true }).count(), 2)
    await page.getByRole('link', { name: 'Go to enquiries', exact: true }).waitFor()
    await page.getByText('Clients appear when you convert an enquiry into a project.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'New client', exact: true }).first().click()
    const clientModal = page.getByRole('dialog', { name: 'New client', exact: true })
    await clientModal.getByRole('radio', { name: 'Company', exact: true }).waitFor()
    assert(await clientModal.getByRole('radio', { name: 'Company', exact: true }).isChecked())
    assert.equal(await clientModal.getByLabel('Website', { exact: true }).count(), 0)
    const clientNameField = clientModal.getByRole('textbox', { name: 'Company name', exact: true })
    await clientNameField.fill('Directory Studio Ltd')
    await clientModal.getByRole('textbox', { name: 'Email', exact: true }).fill('Directory.Contact@Example.com')
    await clientModal.getByText('Individual', { exact: true }).click()
    assert.equal(await clientModal.getByRole('textbox', { name: 'Full name', exact: true }).inputValue(), 'Directory Studio Ltd')
    assert.equal(await clientModal.getByRole('textbox', { name: 'Email', exact: true }).inputValue(), 'Directory.Contact@Example.com')
    await clientModal.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByRole('dialog', { name: 'Discard this client?', exact: true }).getByRole('button', { name: 'Cancel', exact: true }).click()
    await clientModal.getByText('Company', { exact: true }).click()
    await clientModal.getByRole('textbox', { name: 'Name', exact: true }).fill('Directory Contact')
    await clientModal.getByRole('button', { name: 'Create client', exact: true }).click()
    await page.getByRole('heading', { name: 'Directory Studio Ltd', exact: true }).waitFor()
    const createdClientPath = new URL(page.url()).pathname
    await page.getByRole('navigation', { name: 'Breadcrumb', exact: true }).getByRole('link', { name: 'Clients', exact: true }).click()
    await page.getByRole('button', { name: 'Directory Studio Ltd', exact: true }).waitFor()
    await page.getByRole('button', { name: 'New client', exact: true }).first().click()
    await clientNameField.fill('Directory-Studio')
    await clientModal.getByRole('status').getByText(/Directory Studio Ltd already exists/).waitFor()
    await clientModal.getByRole('textbox', { name: 'Email', exact: true }).fill('DIRECTORY.CONTACT@example.com')
    await clientModal.getByRole('status').getByText(/directory.contact@example.com belongs to/).waitFor()
    await clientModal.getByRole('button', { name: 'Use existing', exact: true }).click()
    await page.waitForURL((address) => address.pathname === createdClientPath)

    await page.goto(base + '/crm/enquiries?org=' + otherOrg + '&stage=won&q=previous%20search&due=1&assignee=mine')
    const firstRun = page.getByRole('region', { name: 'Bring every new enquiry into one place' })
    await firstRun.getByRole('button', { name: 'Connect form', exact: true }).waitFor()
    assert.equal(await page.locator('.management-heading .page-summary').count(), 0)
    assert.equal(await page.getByRole('tablist', { name: 'Enquiry stages' }).count(), 0)
    await firstRun.getByRole('button', { name: 'Connect form', exact: true }).click()
    await page.waitForURL((address) => address.pathname === '/crm/enquiries/form')
    const websitePage = page.locator('.crm-form-page')
    await websitePage.getByRole('heading', { name: 'Website form', exact: true }).waitFor()
    assert(await websitePage.evaluate((node) => node.getBoundingClientRect().width <= 760))
    const backToEnquiries = websitePage.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Enquiries', exact: true })
    const backLink = websitePage.locator('.crm-form-back')
    assert.equal(await backLink.getAttribute('href'), await backToEnquiries.getAttribute('href'))
    function checkReturnFilters() {
      const address = new URL(page.url())
      assert.equal(address.pathname, '/crm/enquiries')
      assert.equal(address.searchParams.get('stage'), 'won')
      assert.equal(address.searchParams.get('q'), 'previous search')
      assert.equal(address.searchParams.get('due'), '1')
      assert.equal(address.searchParams.get('assignee'), 'mine')
    }
    await page.setViewportSize({ width: 820, height: 640 })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await page.keyboard.press('Alt+ArrowLeft')
    await page.waitForURL((address) => address.pathname === '/crm/enquiries')
    checkReturnFilters()
    await firstRun.getByRole('button', { name: 'Connect form', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Enquiry actions', exact: true }).count(), 0)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await firstRun.getByRole('button', { name: 'Connect form', exact: true }).click()
    await websitePage.getByRole('switch', { name: 'Form status', exact: true }).click()
    await websitePage.getByRole('button', { name: 'Copy code', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Back to enquiries', exact: true }).click()
    await page.waitForURL((address) => address.pathname === '/crm/enquiries')
    checkReturnFilters()
    await page.getByRole('link', { name: 'Website form live', exact: true }).click()
    await websitePage.getByRole('textbox', { name: 'Form link', exact: true }).waitFor()
    const draftThanks = websitePage.getByRole('textbox', { name: 'Thank-you message', exact: true })
    await draftThanks.fill('Unsaved text that should stay until discarded')
    await page.keyboard.press('Escape')
    assert.equal(new URL(page.url()).pathname, '/crm/enquiries/form')
    await backLink.click()
    const discardForm = page.getByRole('dialog', { name: 'Discard unsaved changes?', exact: true })
    await discardForm.getByRole('button', { name: 'Keep editing', exact: true }).click()
    assert.equal(await draftThanks.inputValue(), 'Unsaved text that should stay until discarded')
    await page.evaluate(() => window.history.back())
    await discardForm.getByRole('button', { name: 'Discard', exact: true }).click()
    await page.waitForURL((address) => address.pathname === '/crm/enquiries')
    checkReturnFilters()
    await page.getByRole('link', { name: 'Website form live', exact: true }).click()
    await websitePage.getByRole('textbox', { name: 'Form link', exact: true }).waitFor()
    assert.equal(await draftThanks.inputValue(), "Thanks! We'll be in touch within 2 working days.")
    const publishedForm = await websitePage.getByRole('textbox', { name: 'Form link', exact: true }).inputValue()
    assert(await websitePage.getByRole('checkbox', { name: 'Email owners and admins', exact: true }).isChecked())
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('crm_save_website_form_settings')
        && response.request().postDataJSON()?.p_patch?.phone === false && response.ok()),
      websitePage.getByRole('switch', { name: 'Phone', exact: true }).click(),
    ])
    assert.equal(await websitePage.getByRole('textbox', { name: 'Form link', exact: true }).inputValue(), publishedForm)
    const thanks = websitePage.getByRole('textbox', { name: 'Thank-you message', exact: true })
    await thanks.fill('Thanks for getting in touch.')
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('crm_save_website_form_settings')
        && response.request().postDataJSON()?.p_patch?.thanks === 'Thanks for getting in touch.' && response.ok()),
      websitePage.getByRole('button', { name: 'Save', exact: true }).click(),
    ])
    const publishedSettings = ok(await anon.rpc('crm_public_website_form', { p_token: new URL(publishedForm).pathname.split('/').pop() }))
    assert.equal(publishedSettings.fields.phone, false)
    assert.equal(publishedSettings.thanks, 'Thanks for getting in touch.')
    await websitePage.getByText('For developers: connect an existing form', { exact: true }).click()
    await websitePage.getByRole('button', { name: 'Generate webhook key', exact: true }).click()
    await websitePage.getByRole('textbox', { name: 'Secret key', exact: true }).waitFor()
    assert.match(await websitePage.getByRole('textbox', { name: 'Secret key', exact: true }).inputValue(), /^[a-f0-9]{64}$/)
    await backToEnquiries.click()
    const liveLink = page.getByRole('link', { name: 'Website form live', exact: true })
    await liveLink.waitFor()
    assert.equal(await liveLink.innerText(), 'Form live')
    await liveLink.click()
    await websitePage.getByText('For developers: connect an existing form', { exact: true }).click()
    assert.match(await websitePage.getByRole('textbox', { name: 'Secret key', exact: true }).inputValue(), /^•+$/)
    await backToEnquiries.click()
    await page.getByRole('button', { name: 'Enquiry actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Enquiry form settings', exact: true }).waitFor()
    await page.getByRole('menuitem', { name: 'Copy form link', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.goto(base + '/crm/enquiries?org=' + otherOrg)
    await page.setViewportSize({ width: 1440, height: 800 })
    await firstRun.getByRole('button', { name: 'New enquiry', exact: true }).click()
    const newEnquiry = page.getByRole('dialog', { name: 'New enquiry', exact: true })
    const from = newEnquiry.getByRole('combobox', { name: 'Client', exact: true })
    const personName = newEnquiry.getByRole('textbox', { name: 'Name', exact: true })
    const personEmail = newEnquiry.getByRole('textbox', { name: 'Email', exact: true })
    const company = newEnquiry.getByRole('textbox', { name: 'Company (optional)', exact: true })
    assert.equal(await newEnquiry.getByRole('textbox', { name: 'Title', exact: true }).count(), 0)
    const add = newEnquiry.getByRole('button', { name: 'Add enquiry', exact: true })
    await personName.and(page.locator(':focus')).waitFor()
    assert.equal(await newEnquiry.getByRole('heading', { name: 'From', exact: true }).count(), 0)
    const identityRow = newEnquiry.locator('.crm-enquiry-label-row')
    await identityRow.locator('label').getByText('Name', { exact: true }).waitFor()
    await identityRow.getByRole('button', { name: 'Existing client?', exact: true }).waitFor()
    const enquiryBody = newEnquiry.locator('.modal-body')
    const enquiryFooter = newEnquiry.locator('.modal-footer')
    assert.equal(await enquiryBody.evaluate((body) => body.scrollTop), 0)
    assert.equal(await newEnquiry.locator('details').getAttribute('open'), null)
    await newEnquiry.evaluate((modal) => Promise.all(modal.getAnimations().map((animation) => animation.finished)))
    const footerBeforeScroll = await enquiryFooter.boundingBox()
    assert(footerBeforeScroll.y + footerBeforeScroll.height <= 800)
    await identityRow.getByText('Required', { exact: true }).waitFor()
    assert.equal(await from.count(), 0)
    assert(await add.isEnabled())
    await add.click()
    await newEnquiry.getByText('Enter a name.', { exact: true }).waitFor()
    await personName.and(page.locator(':focus')).waitFor()
    await personName.fill('abc123')
    await newEnquiry.getByText('Enter a valid name.', { exact: true }).waitFor()
    await personName.fill('abc')
    await personName.press('Tab')
    await newEnquiry.getByText('Enter a full name or add an email address or phone number.', { exact: true }).waitFor()
    assert(await newEnquiry.getByRole('button', { name: 'Save and add another' }).isEnabled())
    await personEmail.fill('invalid-email')
    await personEmail.press('Tab')
    await newEnquiry.getByText('Enter a valid email address.', { exact: true }).waitFor()
    await personEmail.fill('sam@example.test')
    assert(await add.isEnabled())
    await newEnquiry.getByRole('button', { name: 'Project type', exact: true }).click()
    await newEnquiry.getByRole('option', { name: 'Architecture', exact: true }).click()
    assert(await add.isEnabled())
    await personEmail.fill('')
    await personName.fill('Jo Li')
    assert(await add.isEnabled())
    const phone = newEnquiry.getByRole('textbox', { name: 'Phone', exact: true })
    await phone.fill('123')
    await phone.press('Tab')
    await newEnquiry.getByText('Enter a valid phone number for the selected country.', { exact: true }).waitFor()
    await add.click()
    await phone.and(page.locator(':focus')).waitFor()
    await newEnquiry.getByRole('button', { name: 'Phone country code', exact: true }).click()
    await newEnquiry.getByRole('option', { name: 'India (+91)', exact: true }).click()
    await phone.fill('9876543210')
    assert(await add.isEnabled())
    await phone.press('End')
    await phone.press('0')
    assert.equal(await phone.inputValue(), '9876543210')
    await phone.fill('98765432100')
    assert.equal(await phone.inputValue(), '9876543210')
    assert(await add.isEnabled())
    await phone.fill('')
    assert(await add.isEnabled())
    await personName.fill('Directory Contact')
    const suggestion = newEnquiry.locator('.crm-enquiry-match')
    await suggestion.getByText(/Possible match:.*Directory Studio Ltd/).waitFor()
    await personName.fill('Possible duplicate')
    await company.fill('Directory Studio')
    await suggestion.getByText('Possible match: Directory Studio Ltd', { exact: true }).waitFor()
    assert(await add.isEnabled())
    await personEmail.fill('DIRECTORY.CONTACT@EXAMPLE.COM')
    await suggestion.getByText(/Possible match:.*at Directory Studio Ltd/).waitFor()
    await suggestion.getByRole('button', { name: 'Use existing', exact: true }).click()
    const linked = newEnquiry.locator('.crm-enquiry-client-chip')
    await linked.getByText('Directory Studio Ltd', { exact: true }).waitFor()
    await newEnquiry.getByRole('button', { name: 'New person instead', exact: true }).click()
    await personName.and(page.locator(':focus')).waitFor()
    assert.equal(await personName.inputValue(), 'Possible duplicate')
    assert.equal(await company.inputValue(), 'Directory Studio')
    assert.equal(await personEmail.inputValue(), 'DIRECTORY.CONTACT@EXAMPLE.COM')
    await newEnquiry.getByRole('button', { name: 'Existing client?', exact: true }).click()
    await from.and(page.locator(':focus')).waitFor()
    await identityRow.getByRole('button', { name: 'New person instead', exact: true }).waitFor()
    assert.equal(await personName.count(), 0)
    assert.equal(await personEmail.count(), 0)
    assert.equal(await company.count(), 0)
    await add.click()
    await newEnquiry.getByText('Choose a client.', { exact: true }).waitFor()
    await from.and(page.locator(':focus')).waitFor()
    await from.fill('Directory Studio')
    await newEnquiry.getByRole('option', { name: 'Directory Studio Ltd', exact: true }).click()
    await linked.getByText('Directory Studio Ltd', { exact: true }).waitFor()
    await newEnquiry.getByRole('button', { name: 'Change', exact: true }).click()
    await from.fill('directory.contact@example.com')
    await newEnquiry.getByRole('option', { name: 'Directory Contact', exact: true }).click()
    await linked.getByText('Directory Contact', { exact: true }).waitFor()
    await newEnquiry.getByRole('button', { name: 'New person instead', exact: true }).click()
    await personName.fill('First client')
    await personEmail.fill('')
    await company.fill('')
    await newEnquiry.getByRole('button', { name: 'Existing client?', exact: true }).click()
    assert(await add.isDisabled())
    await newEnquiry.getByRole('button', { name: 'New person instead', exact: true }).click()
    await newEnquiry.getByRole('button', { name: 'Source', exact: true }).click()
    await newEnquiry.getByRole('option', { name: 'Referral', exact: true }).click()
    const estimatedValue = newEnquiry.getByRole('textbox', { name: 'Internal opportunity estimate', exact: true })
    const dateTrigger = newEnquiry.getByRole('button', { name: 'Follow-up', exact: true })
    assert.equal(await estimatedValue.getAttribute('placeholder'), '0')
    await estimatedValue.fill('12500')
    await dateTrigger.click()
    assert.equal(await estimatedValue.inputValue(), '12,500')
    const [valueBounds, dateBounds] = await Promise.all([estimatedValue.boundingBox(), dateTrigger.boundingBox()])
    assert(Math.abs(valueBounds.y - dateBounds.y) < 1)
    assert.equal(Math.round(valueBounds.height), 44)
    assert.equal(Math.round(dateBounds.height), 44)
    assert.deepEqual(await enquiryFooter.boundingBox(), footerBeforeScroll)
    const calendar = newEnquiry.getByRole('dialog', { name: 'Choose follow-up date', exact: true })
    const today = calendar.locator('button[aria-current="date"]')
    await today.and(page.locator(':focus')).waitFor()
    assert(await calendar.getByRole('button', { name: 'Previous month', exact: true }).isDisabled())
    assert.equal(await calendar.locator('[role="grid"]').evaluate((grid) => {
      const days = [...grid.querySelectorAll('td button')]
      return days.slice(0, days.findIndex((button) => button.hasAttribute('aria-current'))).every((button) => button.disabled)
    }), true)
    await today.press('ArrowLeft')
    await today.and(page.locator(':focus')).waitFor()
    await today.press('Enter')
    await calendar.waitFor({ state: 'hidden' })
    await dateTrigger.click()
    await today.and(page.locator(':focus')).waitFor()
    await today.press('ArrowRight')
    await calendar.locator('button:focus:not([aria-current="date"])').press('Enter')
    await calendar.waitFor({ state: 'hidden' })
    assert.equal(await newEnquiry.getByRole('button', { name: 'Tomorrow', exact: true }).getAttribute('aria-pressed'), 'true')
    await dateTrigger.click()
    await calendar.locator('td[aria-selected="true"] button:focus').waitFor()
    const monthCaption = calendar.locator('[aria-live="polite"]')
    const currentMonth = await monthCaption.innerText()
    await calendar.getByRole('button', { name: 'Next month', exact: true }).click()
    assert.notEqual(await monthCaption.innerText(), currentMonth)
    await page.keyboard.press('Escape')
    await dateTrigger.and(page.locator(':focus')).waitFor()
    await newEnquiry.getByRole('button', { name: 'Clear follow-up date', exact: true }).click()
    assert.equal(await dateTrigger.innerText(), 'Pick a date')
    await newEnquiry.getByRole('button', { name: 'In 3 days', exact: true }).click()
    await newEnquiry.getByText('More details', { exact: true }).click()
    await newEnquiry.getByLabel('Project location (optional)', { exact: true }).fill('Koramangala, Bengaluru')
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('crm_create_enquiry') && response.ok()),
      newEnquiry.getByRole('button', { name: 'Save and add another', exact: true }).click(),
    ])
    await personName.and(page.locator(':focus')).waitFor()
    assert.equal(await personName.inputValue(), '')
    assert.equal(await enquiryBody.evaluate((body) => body.scrollTop), 0)
    assert.match(await newEnquiry.getByRole('button', { name: 'Source', exact: true }).innerText(), /Referral/)
    assert.equal(await newEnquiry.getByRole('button', { name: 'In 3 days', exact: true }).getAttribute('aria-pressed'), 'true')
    await newEnquiry.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByRole('button', { name: 'First client', exact: true }).click()
    const firstEnquiry = page.getByRole('dialog', { name: 'First client', exact: true })
    const createdActivity = firstEnquiry.getByRole('tabpanel', { name: 'Activity', exact: true })
    await createdActivity.getByText(/created the enquiry\./).waitFor()
    assert.match(await createdActivity.locator('time').first().getAttribute('datetime'), /^\d{4}-\d{2}-\d{2}T/)
    await firstEnquiry.getByRole('tab', { name: 'Details', exact: true }).click()
    const projectDetails = firstEnquiry.getByRole('region', { name: 'Project', exact: true })
    const enquiryDetails = firstEnquiry.getByRole('region', { name: 'Enquiry', exact: true })
    await projectDetails.getByText('Koramangala, Bengaluru', { exact: true }).waitFor()
    await enquiryDetails.getByRole('button', { name: 'Edit source', exact: true }).waitFor()
    assert.equal(await firstEnquiry.getByRole('button', { name: 'Edit project location', exact: true }).count(), 1)
    assert.equal(await firstEnquiry.getByText('Contact and project requirements', { exact: true }).count(), 0)
    await projectDetails.getByRole('button', { name: 'Edit project location', exact: true }).click()
    await firstEnquiry.getByLabel('Project location', { exact: true }).fill('Jayanagar, Bengaluru')
    const [locationSave] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith('/rpc/crm_save_enquiry')),
      firstEnquiry.getByLabel('Project location', { exact: true }).press('Enter'),
    ])
    assert(locationSave.ok(), await locationSave.text())
    await firstEnquiry.getByRole('tab', { name: 'Activity', exact: true }).click()
    await createdActivity.getByText(/changed the project location from “Koramangala, Bengaluru” to “Jayanagar, Bengaluru”/).waitFor()
    await firstEnquiry.getByRole('tab', { name: 'Details', exact: true }).click()
    assert.equal(await firstEnquiry.getByText('Enquiry title', { exact: true }).count(), 0)
    await firstEnquiry.getByRole('button', { name: 'Link to client', exact: true }).click()
    const existingClientSearch = firstEnquiry.getByRole('combobox', { name: 'Search existing clients', exact: true })
    await existingClientSearch.waitFor()
    await existingClientSearch.fill('anything')
    await existingClientSearch.press('Escape')
    await existingClientSearch.waitFor({ state: 'hidden' })
    await firstEnquiry.getByRole('button', { name: 'Link to client', exact: true }).click()
    await firstEnquiry.getByRole('option', { name: 'Create client', exact: true }).click()
    await clientModal.getByText('Individual', { exact: true }).click()
    assert.equal(await clientModal.getByRole('textbox', { name: 'Full name', exact: true }).inputValue(), 'First client')
    await clientModal.getByRole('button', { name: 'Create client', exact: true }).click()
    await firstEnquiry.getByRole('link', { name: 'Client: First client →', exact: true }).waitFor()
    await firstEnquiry.getByRole('button', { name: 'Start project brief', exact: true }).click()
    const presetType = page.getByRole('dialog', { name: 'Start project brief' })
    await presetType.getByLabel('Project type', { exact: true }).waitFor()
    await presetType.getByText('Client · First client', { exact: true }).waitFor()
    assert.equal(await presetType.getByRole('combobox', { name: 'Search clients' }).count(), 0)
    assert.equal(await presetType.getByRole('button', { name: 'Project type', exact: true }).innerText(), 'Architecture')
    const projectName = presetType.getByLabel('Project name', { exact: true })
    assert.equal(await projectName.inputValue(), '')
    await projectName.and(page.locator(':focus')).waitFor()
    await presetType.getByRole('button', { name: 'Jayanagar · Architecture', exact: true }).click()
    assert.equal(await projectName.inputValue(), 'Jayanagar · Architecture')
    await projectName.fill('')
    await presetType.getByText('Opens a draft Brief and moves this enquiry to Scoping.', { exact: true }).waitFor()
    assert.equal(await presetType.getByRole('button', { name: /Copy enquiry (estimate|budget)/ }).count(), 0)
    await presetType.getByRole('button', { name: 'Cancel', exact: true }).click()
    await firstEnquiry.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('link', { name: 'Website form live', exact: true }).click()
    await websitePage.getByRole('switch', { name: 'Form status', exact: true }).click()
    await page.getByRole('button', { name: 'Turn off form', exact: true }).click()
    await websitePage.getByRole('switch', { name: 'Form status', exact: true, checked: false }).waitFor()
    await websitePage.getByText('Turn it on to resume your existing link and website embed.', { exact: true }).waitFor()
    const pausedPage = await publicContext.newPage()
    await pausedPage.goto(publishedForm.replace(/^https?:\/\/[^/]+/, base))
    await pausedPage.getByRole('heading', { name: 'This form is paused', exact: true }).waitFor()
    assert.equal(await pausedPage.getByRole('button', { name: 'Send enquiry', exact: true }).count(), 0)
    await pausedPage.close()
    await backToEnquiries.click()
    await page.getByRole('button', { name: 'Enquiry actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Connect enquiry form', exact: true }).click()
    await websitePage.getByRole('heading', { name: 'Website form', exact: true }).waitFor()
    await backToEnquiries.click()
    const stages = page.getByRole('tablist', { name: 'Enquiry stages' })
    await stages.getByRole('tab', { name: 'Won', exact: true }).click()
    await page.getByText('No won enquiries yet.', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Clear filters', exact: true }).count(), 0)
    await stages.getByRole('tab', { name: /^Open/ }).click()
    await page.getByRole('searchbox', { name: 'Search enquiries', exact: true }).fill('No search match')
    await page.getByText('No enquiries match these filters.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click()
    await page.getByRole('button', { name: 'First client', exact: true }).waitFor()
    await page.setViewportSize({ width: 1024, height: 900 })
    await page.getByRole('button', { name: 'Open enquiry search', exact: true }).click()
    const compactSearch = page.getByRole('searchbox', { name: 'Search enquiries', exact: true })
    assert(await compactSearch.evaluate((input) => input === document.activeElement))
    await compactSearch.pressSequentially('Does not match')
    await page.keyboard.press('Escape')
    await page.getByText('No enquiries match these filters.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Remove Search: Does not match', exact: true }).click()
    await page.waitForURL((address) => !address.searchParams.has('q'))
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(base + '/crm?org=' + org)
    await page.waitForURL((address) => address.pathname === '/crm/enquiries')
    await page.getByRole('tab', { name: 'Won', exact: true }).click()
    const convertedRow = page.locator('.crm-click-row').filter({ has: page.getByRole('link', { name: 'Riverside Fit-out →', exact: true }) })
    await convertedRow.getByRole('button', { name: 'Riverside Ltd', exact: true }).waitFor()
    await convertedRow.getByRole('link', { name: 'Riverside Fit-out →', exact: true }).waitFor()
    await convertedRow.locator('.crm-enquiry-closed time').waitFor()
    await page.getByRole('tab', { name: /^Open/ }).click()
    await page.getByText('Next follow-up', { exact: true }).waitFor()
    await page.getByText('₹12,00,000', { exact: true }).waitFor()
    const pipelineSummary = page.locator('.management-heading .page-summary')
    await pipelineSummary.getByText(/₹12,00,000.* in pipeline/).waitFor()
    await pipelineSummary.locator('.crm-summary-attention').getByText(/follow-ups due/).waitFor()
    await page.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link', { name: 'Clients', exact: true }).waitFor()
    await page.getByRole('button', { name: /^Follow-ups due/ }).waitFor()
    const searchBounds = await page.getByRole('searchbox', { name: 'Search enquiries', exact: true }).boundingBox()
    assert.equal(searchBounds?.width, 220)
    assert.equal(searchBounds?.height, 32)
    for (const control of [page.getByRole('tablist', { name: 'Enquiry stages' }), page.getByRole('button', { name: /^Follow-ups due/ }), page.locator('.filter-menu-pill')]) {
      assert.equal((await control.boundingBox())?.y, searchBounds.y)
    }
    await page.getByRole('button', { name: 'Filter', exact: true }).click()
    const enquiryFilters = page.getByRole('dialog', { name: 'Filters', exact: true })
    await enquiryFilters.getByText('Me', { exact: true }).click()
    await enquiryFilters.getByText('Website', { exact: true }).click()
    await enquiryFilters.getByText('Referral', { exact: true }).click()
    assert.equal(new URL(page.url()).searchParams.get('assignee'), 'me')
    assert.deepEqual(new URL(page.url()).searchParams.get('source').split(','), ['referral', 'website'])
    assert.equal(await enquiryFilters.locator('select').count(), 0)
    await page.keyboard.press('Escape')
    await enquiryFilters.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Remove Source: Website', exact: true }).click()
    assert.equal(new URL(page.url()).searchParams.get('source'), 'referral')
    await page.locator('.filter-menu-pill').getByRole('button', { name: 'Clear filters', exact: true }).click()
    assert.equal(new URL(page.url()).searchParams.get('assignee'), null)
    assert.equal(new URL(page.url()).searchParams.get('source'), null)
    await page.setViewportSize({ width: 719, height: 900 })
    await page.getByRole('button', { name: 'Open enquiry search', exact: true }).waitFor()
    assert(await page.locator('.crm-enquiry-stage-strip').evaluate((strip) => strip.scrollWidth > strip.clientWidth))
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.getByRole('button', { name: 'Board', exact: true }).click()
    const showClosed = page.getByRole('button', { name: 'Show closed', exact: true })
    await showClosed.waitFor()
    assert.equal(await page.getByRole('tablist', { name: 'Enquiry stages' }).count(), 0)
    const column = (stage) => page.locator(`.crm-board-column[data-stage="${stage}"]`)
    await column('new').getByRole('heading').waitFor()
    const newWidth = (await column('new').boundingBox()).width
    assert(newWidth >= 218 && newWidth <= 360)
    assert.equal(Math.round((await column('won').boundingBox()).width), 56)
    const board = page.locator('.crm-board')
    const headers = () => board.locator('.crm-board-header').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height))
    assert.equal(await column('scoping').getByRole('heading', { name: /^Scoping/ }).count(), 1)
    assert.deepEqual(await headers(), [36, 36, 36, 36])
    await showClosed.click()
    const wonLink = column('won').getByRole('link', { name: 'Riverside Fit-out →', exact: true })
    await wonLink.waitFor()
    assert.equal(await wonLink.evaluate((link) => getComputedStyle(link, '::after').content), 'none')
    assert.equal(await wonLink.evaluate((link) => link.previousElementSibling.querySelector('.crm-avatar') !== null), true)
    assert.deepEqual(await headers(), [36, 36, 36, 36, 36, 36])
    const widths = await board.locator('.crm-board-column').evaluateAll((columns) => columns.map((node) => node.getBoundingClientRect().width))
    assert(widths.every((width) => width >= 180 && Math.abs(width - widths[0]) < 1))
    assert(await board.evaluate((node) => node.scrollWidth <= node.clientWidth))
    await page.setViewportSize({ width: 1100, height: 900 })
    assert(await board.evaluate((node) => node.scrollWidth > node.clientWidth))
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.reload()
    await showClosed.and(page.locator('[aria-pressed="true"]')).waitFor()
    assert.equal(await page.evaluate((id) => localStorage.getItem('lign.crm.enquiries.showClosed.' + id), fixture.people.owner.userId), 'true')
    await showClosed.click()
    await page.getByRole('button', { name: /^Expand Won/ }).waitFor()
    const prospectCard = page.locator('.crm-board-card').filter({ has: page.getByRole('button', { name: 'Embedded prospect', exact: true }) })
    async function moveFromMenu(title, stage) {
      await page.getByRole('button', { name: 'Actions for ' + title, exact: true }).press('Enter')
      await page.getByRole('menuitem', { name: 'Move to', exact: true }).press('ArrowRight')
      await page.getByRole('menuitem', { name: stage, exact: true }).click()
    }
    await prospectCard.dragTo(column('proposal_sent'), { sourcePosition: { x: 5, y: 5 } })
    await column('new').getByRole('button', { name: 'Embedded prospect', exact: true }).waitFor()
    await moveFromMenu('Embedded prospect', 'Contacted')
    const contactForStage = page.getByRole('dialog', { name: 'Log contact', exact: true })
    await contactForStage.getByRole('radio', { name: 'No answer', exact: true }).check()
    await contactForStage.getByRole('button', { name: 'Log contact', exact: true }).click()
    await contactForStage.waitFor({ state: 'hidden' })
    await column('new').getByRole('button', { name: 'Embedded prospect', exact: true }).waitFor()
    await moveFromMenu('Embedded prospect', 'Contacted')
    await contactForStage.getByRole('radio', { name: 'Reached', exact: true }).check()
    await contactForStage.getByRole('button', { name: 'Log contact', exact: true }).click()
    await contactForStage.waitFor({ state: 'hidden' })
    await column('contacted').getByRole('button', { name: 'Embedded prospect', exact: true }).waitFor()
    await prospectCard.getByRole('button', { name: 'Actions for Embedded prospect', exact: true }).press('Enter')
    await page.getByRole('menuitem', { name: 'Log contact', exact: true }).click()
    const followUp = page.getByRole('dialog', { name: 'Log contact', exact: true })
    await followUp.getByRole('button', { name: 'Type', exact: true }).click()
    await followUp.getByRole('option', { name: 'WhatsApp', exact: true }).click()
    await followUp.getByRole('radio', { name: 'Sent', exact: true }).check()
    await followUp.getByLabel('What happened?', { exact: true }).fill('Called to confirm the design scope.')
    await followUp.getByLabel('Portfolio link (optional)', { exact: true }).fill('https://example.test/work')
    await followUp.getByRole('radio', { name: 'Schedule a follow-up', exact: true }).check()
    await followUp.getByLabel('Next step', { exact: true }).fill('Call back')
    await followUp.getByRole('button', { name: 'Follow-up', exact: true }).click()
    await followUp.getByRole('dialog', { name: 'Choose follow-up date', exact: true }).locator('[aria-current="date"]').click()
    await followUp.getByRole('button', { name: 'Log contact', exact: true }).click()
    await followUp.waitFor({ state: 'hidden' })
    await prospectCard.locator('time[datetime]').waitFor()
    await prospectCard.getByText('Call back', { exact: true }).waitFor()
    await prospectCard.dragTo(column('lost'), { sourcePosition: { x: 5, y: 5 }, targetPosition: { x: 28, y: 44 } })
    const lostDialog = page.getByRole('dialog', { name: 'Mark enquiry as lost?' })
    assert(await lostDialog.getByRole('button', { name: 'Mark as lost', exact: true }).isDisabled())
    await lostDialog.getByLabel('Timing').check()
    const [lostSave] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith('/rpc/crm_save_enquiry')),
      lostDialog.getByRole('button', { name: 'Mark as lost' }).click(),
    ])
    assert(lostSave.ok(), await lostSave.text())
    await lostDialog.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: /^Expand Lost/ }).click()
    await column('lost').getByText('Lost · Timing', { exact: true }).waitFor()
    await prospectCard.getByRole('button', { name: 'Embedded prospect', exact: true }).click()
    const panel = page.getByRole('dialog', { name: 'Embedded prospect', exact: true })
    await panel.getByText('Called to confirm the design scope.', { exact: true }).waitFor()
    await panel.getByRole('tabpanel', { name: 'Activity', exact: true }).getByText('Enquiry received via website form.', { exact: true }).waitFor()
    assert.equal(await panel.getByRole('link', { name: 'View shared portfolio' }).getAttribute('href'), 'https://example.test/work')
    await panel.getByRole('tabpanel', { name: 'Activity', exact: true }).getByText(/marked this as lost · Timing/).waitFor()
    await panel.getByText(/· cleared$/).waitFor()
    await panel.getByRole('button', { name: 'Reopen', exact: true }).click()
    const reopenDialog = page.getByRole('dialog', { name: 'Reopen this enquiry?', exact: true })
    assert(await reopenDialog.getByRole('radio', { name: 'No follow-up planned', exact: true }).isChecked())
    await reopenDialog.getByRole('button', { name: 'Reopen enquiry', exact: true }).click()
    await panel.getByRole('tabpanel', { name: 'Activity', exact: true }).getByText(/reopened this at Contacted/).waitFor()
    await panel.getByRole('button', { name: 'Start project brief', exact: true }).waitFor()
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    await column('contacted').getByRole('button', { name: 'Embedded prospect', exact: true }).waitFor()
    await moveFromMenu('Unassigned test', 'Won')
    const wonDialog = page.getByRole('dialog', { name: 'Record acceptance outside LIGN', exact: true })
    await wonDialog.getByLabel('Acceptance details', { exact: true }).fill('Client confirmed the commission by email.')
    await wonDialog.getByRole('button', { name: 'Record as won', exact: true }).click()
    await wonDialog.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: /^Expand Won/ }).click()
    await column('won').getByRole('button', { name: 'Unassigned test', exact: true }).waitFor()
    await prospectCard.dragTo(column('scoping'), { sourcePosition: { x: 5, y: 5 } })
    const conversion = page.getByRole('dialog', { name: 'Start project brief', exact: true })
    await conversion.waitFor()
    await conversion.getByRole('button', { name: 'Cancel', exact: true }).click()
    await column('contacted').getByRole('button', { name: 'Embedded prospect', exact: true }).waitFor()
    await moveFromMenu('Embedded prospect', 'Scoping')
    assert.equal(await conversion.getByLabel('Project name').inputValue(), '')
    assert(await conversion.getByRole('button', { name: 'Start project brief', exact: true }).isDisabled())
    assert.equal(await conversion.getByPlaceholder('Search clients', { exact: true }).count(), 0)
    assert.equal(await conversion.getByText(/^Client ·/).count(), 0)
    await conversion.getByLabel('Project name').fill('Landscape MVP')
    await conversion.getByRole('button', { name: 'Project type', exact: true }).getByText('Landscape design', { exact: true }).waitFor()
    assert.equal(await conversion.getByLabel('Scope in draft Brief').count(), 0)
    assert.equal(await conversion.getByLabel('Timing in draft Brief').count(), 0)
    assert.equal(await conversion.getByLabel('Budget in draft Brief (optional)', { exact: true }).count(), 0)
    await conversion.getByRole('button', { name: 'Start project brief', exact: true }).click()
    await page.waitForURL((address) => address.pathname.endsWith('/brief'), { timeout: 60_000 })
    const convertedProjectId = new URL(page.url()).pathname.split('/').at(-2)
    const convertedBrief = ok(await owner.rpc('get_project_brief', { p_project_id: convertedProjectId })).brief.document
    assert.deepEqual(convertedBrief.disciplines, ['landscaping'])
    for (const id of ['scope', 'schedule', 'budget', 'site_address']) {
      assert.equal(convertedBrief.fields.find((field) => field.id === id).answer, '')
    }
    const fromEnquiry = page.getByRole('complementary', { name: 'From the enquiry', exact: true })
    await fromEnquiry.getByText('A landscape plan', { exact: true }).waitFor()
    await fromEnquiry.getByText('Indiranagar, Bengaluru', { exact: true }).waitFor()
    await fromEnquiry.getByText('25k–30k', { exact: true }).waitFor()
    assert.equal(await fromEnquiry.getByText(/25,000/).count(), 0)
    const siteAddress = page.getByRole('region', { name: 'Scope', exact: true }).getByRole('textbox', { name: 'Site address', exact: true })
    await siteAddress.waitFor()
    assert.equal(await siteAddress.inputValue(), '')
    assert(await siteAddress.isEditable())
    await page.getByRole('button', { name: 'Project actions', exact: true }).click()
    await page.getByRole('menuitem', { name: /^(Close project|Mark complete)$/ }).click()
    const projectExit = page.getByRole('dialog', { name: /^(Close this project|Mark this project complete)\?$/ })
    await projectExit.getByRole('checkbox', { name: 'Mark the linked enquiry as lost', exact: true }).waitFor()
    await projectExit.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.goto(base + '/crm/enquiries?org=' + org)
    const linkedCard = column('scoping').locator('.crm-board-card').filter({ has: page.getByRole('button', { name: 'Embedded prospect', exact: true }) })
    const activeBrief = linkedCard.getByRole('link', { name: 'Open brief', exact: true })
    await activeBrief.waitFor()
    assert.match(await activeBrief.getAttribute('href'), /\/brief$/)
    assert.equal(await linkedCard.getAttribute('draggable'), 'false')
    await linkedCard.getByRole('button', { name: 'Actions for Embedded prospect', exact: true }).press('Enter')
    assert(await page.getByRole('menuitem', { name: 'Move to · Stage follows project', exact: true }).isDisabled())
    await page.getByRole('menuitem', { name: 'Mark as lost', exact: true }).click()
    await lostDialog.getByRole('checkbox', { name: 'Close the linked project too', exact: true }).waitFor()
    await lostDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    const closedWorkspace = await createWorkspace(otherOrg, 'Closed enquiries')
    for (const [name, value] of [['Won studio A', 400000], ['Won studio B', 600000]]) {
      const p_data = { name, estimated_value: value, currency: 'USD' }
      const id = ok(await owner.rpc('crm_save_enquiry', { p_workspace: closedWorkspace, p_id: null, p_data }))
      ok(await owner.rpc('crm_save_enquiry', {
        p_workspace: closedWorkspace, p_id: id, p_expected: (await assignmentRecord(id)).updated_at,
        p_data: { ...p_data, status: 'won', stage_note: 'Client accepted by email.' },
      }))
    }
    await page.goto(base + '/crm/enquiries?org=' + otherOrg + '&workspace=' + closedWorkspace)
    const closedSummary = page.locator('.management-heading .page-summary')
    await closedSummary.getByText('2 won', { exact: true }).waitFor()
    await closedSummary.getByText('$1.0M', { exact: true }).waitFor()
    await page.setViewportSize({ width: 820, height: 1000 })
    const addClientForList = (name, kind, website) => owner.rpc('crm_save_client', {
      p_workspace: null, p_id: null, p_data: { organization_id: org, name, kind, website },
    }).then(ok)
    const futureClient = await addClientForList('Future house', 'company', 'https://www.future-house.example')
    const pastClient = await addClientForList('Past account', 'individual', null)
    ok(await owner.rpc('crm_change_contact', {
      p_client: futureClient, p_contact: null, p_action: 'save', p_data: { name: 'Design contact', email: 'future-contact@example.com' },
    }))
    const prospectWorkspace = await createWorkspace(org, 'Prospect workspace')
    const prospectArgs = {
      p_workspace: prospectWorkspace, p_id: null, p_data: { client_id: futureClient, name: 'Extension enquiry', status: 'new' },
    }
    const futureEnquiry = ok(await owner.rpc('crm_save_enquiry', prospectArgs))
    await logTouchpoint(owner, futureEnquiry, { outcome: 'spoke', followUp: 'none' })
    const pastData = { name: 'Former lead', client_id: pastClient }
    const former = ok(await save(owner, pastData))
    ok(await save(owner, { ...pastData, status: 'lost', lost_reason: 'Timing' }, former, (await assignmentRecord(former)).updated_at))
    const pastProject = ok(await owner.rpc('crm_create_project', {
      ...args, p_enquiry: null, p_client: pastClient, p_request: randomUUID(), p_name: 'Former project', p_code: 'FP',
    }))
    ok(await service.from('projects').update({ status: 'closed' }).eq('id', pastProject))
    const leadOnly = ok(await createEnquiry(owner, { name: 'Enquiry Contact', title: 'Enquiry only project lead' }))
    const leadOnlyVersion = ok(await owner.from('crm_enquiries').select('updated_at').eq('id', leadOnly).single())
    const enquiryClient = ok(await owner.rpc('crm_create_client', {
      p_org: org, p_workspace: prospectWorkspace, p_data: { kind: 'company', name: 'Enquiry-only account' },
      p_enquiry: leadOnly, p_enquiry_expected: leadOnlyVersion.updated_at,
    }))
    const origin = ok(await owner.from('crm_clients').select('created_manually').eq('id', enquiryClient).single())
    assert.equal(origin.created_manually, false)
    await page.goto(base + '/crm?org=' + org + '&view=clients')
    const clientRow = (name) => page.locator('.crm-client-grid.crm-click-row').filter({ has: page.getByRole('button', { name, exact: true }) })
    await clientRow('Direct client').getByText('No projects yet', { exact: true }).waitFor({ timeout: 60_000 })
    assert.equal(await page.getByRole('tablist', { name: 'Client status' }).count(), 0)
    assert.equal(await clientRow('Enquiry-only account').count(), 0)
    await clientRow('Future house').getByText('future-house.example', { exact: true }).waitFor()
    await clientRow('Future house').getByText('+1', { exact: true }).waitFor()
    await clientRow('Future house').getByText('No projects yet', { exact: true }).waitFor()
    await clientRow('Future house').locator('time').filter({ hasText: 'Enquiry moved to Contacted' }).waitFor()
    await clientRow('Past account').getByText('1 completed', { exact: true }).waitFor()
    ok(await owner.rpc('crm_create_project', {
      ...args, p_enquiry: null, p_client: enquiryClient, p_request: randomUUID(), p_name: 'First project from lead', p_code: 'LEAD',
    }))
    await page.reload()
    await clientRow('Enquiry-only account').getByText('1 in progress', { exact: true }).waitFor({ timeout: 60_000 })
    const clientSearch = page.getByRole('searchbox', { name: 'Search clients or contacts' })
    await clientSearch.fill('future-contact@example.com')
    await clientRow('Future house').locator('mark').getByText('future-contact@example.com', { exact: true }).waitFor()
    await page.getByText('1 client', { exact: true }).waitFor()
    await clientSearch.press('Escape')
    assert.equal(await clientSearch.inputValue(), '')
    await clientSearch.fill('future-house.example')
    await clientRow('Future house').locator('mark').getByText('future-house.example', { exact: true }).waitFor()
    await clientSearch.fill('No client matches this')
    await page.getByText('No clients match “No client matches this”.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Clear search', exact: true }).click()
    await page.getByRole('button', { name: 'Sort: Recently active', exact: true }).click()
    await page.getByRole('menuitemradio', { name: 'Name A–Z', exact: true }).click()
    await page.locator('.crm-client-grid.crm-click-row').first().getByRole('button', { name: 'Direct client', exact: true }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('sort'), 'name')
    await page.getByRole('button', { name: 'Sort: Name A–Z', exact: true }).click()
    await page.getByRole('menuitemradio', { name: 'Most projects', exact: true }).click()
    await page.locator('.crm-client-grid.crm-click-row').first().getByRole('button', { name: 'Riverside Ltd', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Filter', exact: true }).click()
    await page.getByRole('dialog', { name: 'Filters', exact: true }).getByText('Companies', { exact: true }).click()
    assert.equal(new URL(page.url()).searchParams.get('type'), 'company')
    await page.reload()
    await page.getByRole('button', { name: 'Remove Type: Companies', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Sort: Most projects', exact: true }).waitFor()
    await clientRow('Riverside Ltd').waitFor({ timeout: 60_000 })
    await page.getByRole('button', { name: 'Remove Type: Companies', exact: true }).click()
    assert.equal(new URL(page.url()).searchParams.get('type'), null)
    const switchWorkspace = async (name) => {
      await page.getByRole('button', { name: 'Switch workspace', exact: true }).click()
      await page.getByRole('menuitem', { name, exact: true }).click()
    }
    await switchWorkspace('Interiors')
    await clientRow('Riverside Ltd').waitFor({ timeout: 60_000 })
    assert.equal(await clientRow('Direct client').count(), 0)
    await switchWorkspace('Prospect workspace')
    await page.getByRole('heading', { name: 'No clients yet', exact: true }).waitFor()
    assert.equal(await clientRow('Future house').count(), 0)
    await switchWorkspace('All workspaces')
    await clientRow('Direct client').getByRole('button', { name: 'Actions for Direct client' }).click()
    await page.getByRole('menuitem', { name: 'New enquiry for this client', exact: true }).click()
    const linkedEnquiry = page.getByRole('dialog', { name: 'New enquiry' })
    await linkedEnquiry.locator('.crm-enquiry-client-chip').getByText('Direct client', { exact: true }).waitFor()
    assert.equal(await linkedEnquiry.getByRole('textbox', { name: 'Title', exact: true }).count(), 0)
    await linkedEnquiry.getByRole('button', { name: 'Cancel', exact: true }).click()
    await clientRow('Direct client').getByRole('button', { name: 'Actions for Direct client' }).click()
    await page.getByRole('menuitem', { name: 'Delete client…', exact: true }).click()
    await page.getByRole('dialog', { name: 'Delete Direct client?', exact: true }).getByRole('button', { name: 'Cancel', exact: true }).click()
    await clientRow('Direct client').getByRole('button', { name: 'Actions for Direct client' }).click()
    await page.getByRole('menuitem', { name: 'Merge into another client…', exact: true }).click()
    const merge = page.getByRole('dialog', { name: 'Merge into another client' })
    await merge.getByRole('button', { name: 'Client to keep', exact: true }).click()
    await merge.getByRole('combobox').fill('Future house')
    await merge.getByRole('option', { name: 'Future house', exact: true }).click()
    await merge.getByText('1 contact, 0 projects and 0 enquiries will move to Future house.', { exact: true }).waitFor()
    await merge.getByRole('button', { name: 'Merge', exact: true }).click()
    await page.getByText('Merged into Future house', { exact: true }).waitFor()
    await page.getByRole('navigation', { name: 'Breadcrumb', exact: true }).getByRole('link', { name: 'Clients', exact: true }).click()
    assert.equal(new URL(page.url()).searchParams.get('sort'), 'projects')
    await clientRow('Embedded prospect').getByText('1 in progress', { exact: true }).waitFor()
    const projectClientMenu = () => clientRow('Embedded prospect').getByRole('button', { name: 'Actions for Embedded prospect' }).click()
    await projectClientMenu()
    const blockedDelete = page.getByRole('menuitem', { name: /Delete client…/ })
    assert.equal(await blockedDelete.getAttribute('aria-disabled'), 'true')
    await blockedDelete.getByText('Move or unlink its projects first', { exact: true }).waitFor()
    await page.getByRole('menuitem', { name: 'Edit details', exact: true }).waitFor()
    assert.equal(new URL(page.url()).pathname, '/crm/clients')
    await page.getByRole('menuitem', { name: 'Give project access', exact: true }).click()
    const accessDialog = page.getByRole('dialog', { name: 'Give project access', exact: true })
    const futureContact = 'project-contact-' + randomUUID() + '@example.com'
    await accessDialog.getByRole('button', { name: 'Who', exact: true }).click()
    await accessDialog.getByRole('option', { name: 'Invite a new person', exact: true }).click()
    await accessDialog.getByRole('textbox', { name: 'Name (optional)' }).fill('Project contact')
    await accessDialog.getByRole('textbox', { name: 'Email', exact: true }).fill(futureContact)
    assert(await accessDialog.getByRole('button', { name: 'Give access', exact: true }).isDisabled())
    await accessDialog.getByRole('radio', { name: /^Approver/ }).check()
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('crm_grant_client_project_access') && response.ok()),
      accessDialog.getByRole('button', { name: 'Give access', exact: true }).click(),
    ])
    await page.getByText('Invitation queued', { exact: true }).waitFor()
    await projectClientMenu()
    await page.getByRole('menuitem', { name: 'Open client', exact: true }).click()
    await page.getByRole('heading', { name: 'Embedded prospect', exact: true }).waitFor()
    await page.getByRole('link', { name: 'Open Landscape MVP', exact: true }).waitFor()
    await page.getByText('Invited · not joined yet', { exact: false }).waitFor()
    const clientColumns = page.locator('.crm-client-columns')
    const previousViewport = page.viewportSize()
    for (const [width, count] of [[1440, 2], [834, 1]]) {
      await page.setViewportSize({ width, height: 1000 })
      assert.equal(await clientColumns.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length), count)
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    }
    if (previousViewport) await page.setViewportSize(previousViewport)
    assert.equal(await page.getByRole('heading', { name: 'Waiting on Embedded prospect', exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Add contact', exact: true }).click()
    const addContactDialog = page.getByRole('dialog', { name: 'Add contact', exact: true })
    await addContactDialog.getByRole('switch', { name: 'Primary contact', exact: true }).click()
    assert.equal(await addContactDialog.getByRole('switch', { name: 'Primary contact', exact: true }).getAttribute('aria-checked'), 'true')
    await addContactDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    const editDetails = page.getByRole('dialog', { name: 'Edit details', exact: true })
    await editDetails.getByRole('button', { name: 'Industry', exact: true }).click()
    await editDetails.getByRole('option', { name: 'Retail', exact: true }).click()
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('crm_update_client_profile') && response.ok()),
      editDetails.getByRole('button', { name: 'Save', exact: true }).click(),
    ])
    await page.locator('.crm-client-meta').getByText('Retail', { exact: true }).waitFor()
    await page.getByRole('textbox', { name: 'Add a note', exact: true }).click()
    await page.locator('textarea[aria-label="Add a note"]').fill('Discuss the next phase')
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('crm_change_client_note') && response.ok()),
      page.getByRole('button', { name: 'Save note', exact: true }).click(),
    ])
    await page.getByText('Discuss the next phase', { exact: true }).waitFor()
    await page.getByRole('tab', { name: 'Notes', exact: true }).click()
    await page.getByText('Discuss the next phase', { exact: true }).waitFor()
    await page.getByRole('button', { name: /Actions for note by/ }).click()
    await page.getByRole('menuitem', { name: 'Pin', exact: true }).click()
    await page.getByLabel('Pinned note').waitFor()
    await page.locator('.crm-client-heading').getByRole('button', { name: 'New project', exact: true }).click()
    assert.equal(await page.locator('.crm-client-heading').locator('.crm-client-status').count(), 0)
    const presetProject = page.getByRole('dialog', { name: 'New project', exact: true })
    await presetProject.getByRole('textbox', { name: 'Project name' }).waitFor()
    assert.equal(await presetProject.getByLabel('Find a client', { exact: true }).count(), 0)
    assert.equal(await presetProject.getByRole('button', { name: 'Link an existing client', exact: true }).count(), 0)
    await presetProject.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.goto(base + '/people?org=' + org + '&tab=external')
    await page.waitForURL((address) => address.pathname === '/crm/clients')
    await page.goto(base + '/settings/modules?org=' + org)
    await page.getByRole('switch', { name: 'CRM', exact: true }).click()
    await page.getByRole('button', { name: 'Turn off', exact: true }).click()
    await page.locator('[role="switch"][aria-checked="false"]').waitFor()
    await page.goto(base + '/crm/enquiries?org=' + org)
    await page.getByRole('heading', { name: 'CRM is turned off', exact: true }).waitFor()
    assert.equal(await page.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link', { name: 'Clients', exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Turn on CRM', exact: true }).click()
    await page.getByRole('heading', { name: 'Enquiries', exact: true }).waitFor()
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  } catch (error) {
    await page.screenshot({ path: 'ops/.tmp/crm-browser-failure.png' })
    throw error
  } finally { landing.close(); await browser.close() }
} else {
  const response = await handler(new Request(config.API_URL + '/functions/v1/crm-intake', {
    method: 'POST', body: JSON.stringify({ token: form.token, submissionId: randomUUID(), name: 'Form lead', email: 'formlead@example.test', phone: '+14155552671', requirements: 'Landscape' }),
  }))
  assert.equal(response.status, 200)
}
const freshForm = await handler(new Request(config.API_URL + '/functions/v1/crm-intake', {
  method: 'POST', body: JSON.stringify({ token: form.token, submissionId: randomUUID(), name: 'Unconverted prospect', email: 'unconverted@example.test', phone: '+14155552671', requirements: 'Intake notification check' }),
}))
assert.equal(freshForm.status, 200)
const lastForm = ok(await owner.from('crm_enquiries').select('id,source,client_id').eq('organization_id', org).eq('name', 'Unconverted prospect').single())
assert.equal(lastForm.source, 'form')
assert.equal(lastForm.client_id, null)
assert.deepEqual(ok(await service.from('notifications').select('recipient_profile_id').eq('subject_id', lastForm.id).eq('event_type', 'crm.enquiry_received')),
  [{ recipient_profile_id: fixture.people.owner.userId }])
const drawer = ok(await owner.rpc('list_notification_drawer', { p_org: org }))
const receivedRows = drawer.rows.filter((row) => row.event_type === 'crm.enquiry_received')
assert(receivedRows.length >= 2)
assert(receivedRows.every((row) => row.ids.length === 1))
const freshNotice = receivedRows.find((row) => row.subject_id === lastForm.id)
assert.equal(freshNotice?.object_name, 'Unconverted prospect')
const lastFormVersion = ok(await owner.from('crm_enquiries').select('updated_at').eq('id', lastForm.id).single())
ok(await owner.rpc('crm_save_enquiry', {
  p_workspace: workspace, p_id: lastForm.id, p_expected: lastFormVersion.updated_at,
  p_data: { name: 'Renamed prospect' },
}))
const renamedNotices = ok(await owner.rpc('list_notification_drawer', { p_org: org, p_notification_id: freshNotice.id }))
assert.equal(renamedNotices.rows[0].object_name, 'Renamed prospect')
await setModule(false, 'all_members')
assert(!ok(await owner.rpc('list_notification_drawer', { p_org: org })).rows.some((row) => row.event_type.startsWith('crm.')))
await setModule(true, 'all_members')
for (let attempt = 0; attempt < 6; attempt++) {
  const limited = await handler(new Request(config.API_URL + '/functions/v1/crm-intake', {
    method: 'POST', headers: { 'cf-connecting-ip': '192.0.2.81' },
    body: JSON.stringify({ token: form.token, submissionId: randomUUID(), name: 'Rate test', email: 'ratetest@example.test', phone: '+14155552671', requirements: 'Test' }),
  }))
  assert.equal(limited.status, attempt < 5 ? 200 : 429)
}
await settings('form', 'pause')
const revoked = await handler(new Request(config.API_URL + '/functions/v1/crm-intake', {
  method: 'POST', body: JSON.stringify({ token: form.token, submissionId: randomUUID(), name: 'Form lead', email: 'formlead@example.test', phone: '+14155552671', requirements: 'Landscape' }),
}))
assert.equal(revoked.status, 403)
const resumed = await settings('form', 'resume')
assert.equal(resumed.token, form.token)
assert.equal(resumed.firstPublished, undefined)
await settings('form', 'revoke')
console.log('PASS CRM scope, private files, conversion, client profiles, note permissions, paginated activity, reminder delivery, scoped access, website form settings, routed intake, enquiry emails and webhook retries' +
  (process.env.PLAYWRIGHT_MODULE ? ', and desktop/iPad browser handoff' : ''))
