// Local-only regression for studio-wide removal and invitation races.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(new URL('../../app/package.json', import.meta.url))
const { createClient } = require('@supabase/supabase-js')
const config = JSON.parse(readFileSync(new URL('../../ops/.tmp/access-local.json', import.meta.url)))
assert.equal(new URL(config.API_URL).host, '127.0.0.1:58321')
const options = { auth: { persistSession: false, autoRefreshToken: false } }
const service = createClient(config.API_URL, config.SERVICE_ROLE_KEY, options)
const stamp = Date.now()
const password = 'Studio-offboard-local-42!'
const ok = (r) => { assert.equal(r.error, null, r.error?.message); return r.data }
const denied = (r, code = '42501') => assert.equal(r.error?.code, code, r.error?.message)
const pass = (message) => console.log('PASS ' + message)

const people = {}
for (const key of ['owner', 'manager', 'leadA', 'senior', 'junior']) {
  const email = `offboard-${key.toLowerCase()}-${stamp}@example.test`
  const user = ok(await service.auth.admin.createUser({ email, password, email_confirm: true })).user
  const client = createClient(config.API_URL, config.ANON_KEY, options)
  ok(await client.auth.signInWithPassword({ email, password }))
  people[key] = { userId: user.id, email, client }
}
const owner = people.owner.client
const orgId = ok(await service.from('organizations').insert({
  name: 'Offboarding studio ' + stamp, slug: 'offboarding-studio-' + stamp,
}).select('id').single()).id
ok(await service.from('organization_members').insert({
  organization_id: orgId, user_id: people.owner.userId, role: 'owner', status: 'active',
}))
for (const key of ['manager', 'leadA', 'senior', 'junior']) {
  ok(await owner.rpc('add_org_member', {
    p_organization_id: orgId, p_user_id: people[key].userId, p_role: key === 'manager' ? 'admin' : 'member',
  }))
}
const wsA = ok(await owner.rpc('create_workspace_team', {
  p_organization_id: orgId, p_name: 'First workspace',
  p_lead_user_id: people.leadA.userId, p_member_user_ids: [people.senior.userId],
}))
const wsB = ok(await owner.rpc('create_workspace_team', {
  p_organization_id: orgId, p_name: 'Second workspace', p_lead_user_id: people.owner.userId,
}))
const membership = async (workspaceId, userId) => ok(await service.from('workspace_members').select('id,status')
  .eq('workspace_id', workspaceId).eq('user_id', userId).single())
const participant = async (projectId, workspaceMember) => ok(await service.from('project_participants').select('id,status')
  .eq('project_id', projectId).eq('workspace_member_id', workspaceMember).single())
const createProject = async (actor, workspaceId, name, lead = null) => ok(await actor.rpc('create_project_full', {
  p_workspace_id: workspaceId, p_name: name, p_lead_member_id: lead, p_client_emails: [],
}))[0].out_project_id
const pA1 = await createProject(owner, wsA, 'First project', (await membership(wsA, people.senior.userId)).id)
const pB1 = await createProject(owner, wsB, 'Second project')
const pB2 = await createProject(owner, wsB, 'Pending invitation project')

const offboard = (actor, subject, studioId = orgId) => actor.rpc('offboard_studio_person', {
  p_organization_id: studioId, p_user_id: subject.userId, p_email: subject.email,
})
denied(await offboard(people.leadA.client, people.junior))
denied(await offboard(people.manager.client, people.owner))
denied(await offboard(owner, people.senior), '23514')
assert.equal((await membership(wsA, people.senior.userId)).status, 'active')
assert.equal(ok(await service.from('organization_members').select('status')
  .eq('organization_id', orgId).eq('user_id', people.senior.userId).single()).status, 'active')

const departingEmail = `departing-designer-${stamp}@example.test`
const departingUser = ok(await service.auth.admin.createUser({
  email: departingEmail, password, email_confirm: true,
})).user
const departingClient = createClient(config.API_URL, config.ANON_KEY, options)
ok(await departingClient.auth.signInWithPassword({ email: departingEmail, password }))
const departing = { userId: departingUser.id, email: departingEmail }
const departingMembership = ok(await owner.rpc('add_org_member', {
  p_organization_id: orgId, p_user_id: departing.userId, p_role: 'admin',
}))
for (const [workspaceId, projectId] of [[wsA, pA1], [wsB, pB1]]) {
  const memberId = ok(await owner.rpc('assign_workspace_architect', {
    p_workspace_id: workspaceId, p_user_id: departing.userId, p_role: 'member',
  }))
  ok(await owner.rpc('add_project_participant', {
    p_project_id: projectId, p_workspace_member_id: memberId, p_stakeholder_id: null, p_role: 'contributor',
  }))
}
ok(await owner.rpc('change_org_member_role', {
  p_organization_member_id: departingMembership, p_role: 'member',
}))
assert.deepEqual(ok(await departingClient.from('projects').select('id')).map(({ id }) => id).sort(), [pA1, pB1].sort())
const [pendingAccess] = ok(await owner.rpc('invite_project_participant', {
  p_workspace_id: wsB, p_project_id: pB2, p_email: departingEmail, p_role: 'reviewer',
}))

const secondStudio = ok(await service.from('organizations').insert({
  name: 'Independent practice ' + stamp, slug: 'independent-practice-' + stamp,
}).select('id').single()).id
ok(await service.from('organization_members').insert({
  organization_id: secondStudio, user_id: people.owner.userId, role: 'owner', status: 'active',
}))
const secondWorkspace = ok(await owner.rpc('create_workspace_team', {
  p_organization_id: secondStudio, p_name: 'Independent workspace', p_lead_user_id: people.owner.userId,
}))
const secondProject = await createProject(owner, secondWorkspace, 'Independent project')
const [otherInvite] = ok(await owner.rpc('invite_project_participant', {
  p_workspace_id: secondWorkspace, p_project_id: secondProject, p_email: departingEmail, p_role: 'approver',
}))
ok(await departingClient.rpc('claim_stakeholder_invitation', { p_token: otherInvite.out_token }))
ok(await offboard(owner, departing))
ok(await offboard(owner, departing))
assert.equal(ok(await service.from('organization_members').select('status')
  .eq('organization_id', orgId).eq('user_id', departing.userId).single()).status, 'removed')
for (const [workspaceId, projectId] of [[wsA, pA1], [wsB, pB1]]) {
  const former = await membership(workspaceId, departing.userId)
  assert.equal(former.status, 'removed')
  assert.equal((await participant(projectId, former.id)).status, 'removed')
}
assert.equal(ok(await service.from('invitations').select('status').eq('id', pendingAccess.out_invitation_id).single()).status, 'revoked')
denied(await departingClient.rpc('claim_stakeholder_invitation', { p_token: pendingAccess.out_token }))
assert.deepEqual(ok(await departingClient.from('projects').select('id')).map(({ id }) => id), [secondProject])
pass('Changing to Member preserves assignments; full offboarding is atomic, removes studio access and invitations, and preserves other studios')

const racingEmail = `offboarding-race-${stamp}@example.test`
const racingUser = ok(await service.auth.admin.createUser({ email: racingEmail, password, email_confirm: true })).user
const racingClient = createClient(config.API_URL, config.ANON_KEY, options)
ok(await racingClient.auth.signInWithPassword({ email: racingEmail, password }))
const [studioInvitation] = ok(await owner.rpc('invite_org_member', {
  p_organization_id: orgId, p_email: racingEmail, p_role: 'member',
}))
const [workspaceInvitation] = ok(await owner.rpc('invite_workspace_member', {
  p_workspace_id: wsA, p_email: racingEmail, p_role: 'member',
}))
const [removed, ...claims] = await Promise.all([
  offboard(owner, { userId: racingUser.id, email: racingEmail }),
  racingClient.rpc('accept_org_invitation', { p_token: studioInvitation.out_token }),
  racingClient.rpc('accept_invitation', { p_token: workspaceInvitation.out_token }),
])
ok(removed)
for (const claim of claims) if (claim.error) denied(claim)
assert.deepEqual(ok(await racingClient.from('workspaces').select('id')), [])
assert.equal(ok(await service.from('organization_members').select('id')
  .eq('organization_id', orgId).eq('user_id', racingUser.id).eq('status', 'active')).length, 0)
pass('Concurrent invitation acceptance cannot restore access after offboarding')
