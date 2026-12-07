// Local-only regression for conversations, read state, mentions and tenant isolation.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'

const require = createRequire(new URL('../../app/package.json', import.meta.url))
const { createClient } = require('@supabase/supabase-js')
const config = JSON.parse(readFileSync(new URL('../../ops/.tmp/access-local.json', import.meta.url)))
const fixture = JSON.parse(readFileSync(new URL('../../ops/.tmp/planning-fixture.json', import.meta.url)))
assert.equal(new URL(config.API_URL).host, '127.0.0.1:58321')
const options = { auth: { persistSession: false, autoRefreshToken: false } }
const service = createClient(config.API_URL, config.SERVICE_ROLE_KEY, options)
const ok = (response) => { assert.equal(response.error, null, response.error?.message); return response.data }
const denied = (response) => assert.equal(response.error?.code, '42501', response.error?.message)
const workspace = fixture.wsA
const org = ok(await service.from('workspaces').select('organization_id').eq('id', workspace).single()).organization_id
async function login(email) {
  const api = createClient(config.API_URL, config.ANON_KEY, options)
  ok(await api.auth.signInWithPassword({ email, password: fixture.password }))
  return api
}
async function account(name) {
  const email = `chat-${name}-${randomUUID()}@example.test`
  const user = ok(await service.auth.admin.createUser({ email, password: fixture.password, email_confirm: true })).user
  return { id: user.id, email, api: await login(email) }
}
const owner = await login(fixture.people.owner.email)
const teammate = await account('teammate')
const external = await account('consultant')
const outsider = (await account('outsider')).api
ok(await owner.rpc('add_org_member', { p_organization_id: org, p_user_id: teammate.id, p_role: 'member' }))
const membership = ok(await owner.rpc('assign_workspace_architect', {
  p_workspace_id: workspace, p_user_id: teammate.id, p_role: 'member',
}))
const create = async (name) => ok(await owner.rpc('create_project_full', {
  p_workspace_id: workspace, p_name: name, p_client_emails: [],
}))[0].out_project_id
const project = await create('Internal chats test ' + Date.now())
const unassigned = await create('Other chat test ' + Date.now())
ok(await owner.rpc('add_project_participant', {
  p_project_id: project, p_workspace_member_id: membership, p_stakeholder_id: null, p_role: 'contributor',
}))
const [invited] = ok(await owner.rpc('invite_project_participant', {
  p_workspace_id: workspace, p_project_id: project, p_email: external.email, p_role: 'reviewer',
}))
ok(await external.api.rpc('claim_stakeholder_invitation', { p_token: invited.out_token }))

const args = (id) => ({ p_workspace_id: workspace, p_project_id: id })
const list = async (api) => ok(await api.rpc('list_internal_chats', { p_organization_id: org }))
const send = (api, id, text, mentions = [], clientId = randomUUID()) =>
  api.rpc('send_internal_chat_message', { ...args(id), p_client_id: clientId, p_body: text, p_mentions: mentions })
const messages = (api, id) => api.rpc('list_internal_chat_messages', args(id))
const teamMessage = ok(await send(owner, null, 'Workspace meeting at noon.'))
const clientId = randomUUID()
const projectMessage = ok(await send(owner, project, 'Please review the entrance layout.', [teammate.id], clientId))
assert.equal(ok(await send(owner, project, 'Please review the entrance layout.', [teammate.id], clientId)), projectMessage)
assert.notEqual(teamMessage, projectMessage)
assert.deepEqual(ok(await messages(teammate.api, project)).map(({ id }) => id), [projectMessage])
assert.equal(ok(await messages(teammate.api, null))[0].id, teamMessage)
assert((await list(teammate.api)).some((chat) => chat.project_id === project && chat.unread))
assert(!(await list(teammate.api)).some((chat) => chat.project_id === unassigned))
assert.deepEqual(await list(external.api), [])
assert.deepEqual(await list(outsider), [])
for (const actor of [external.api, outsider]) {
  denied(await messages(actor, project))
  denied(await messages(actor, null))
  denied(await send(actor, project, 'Should not send.'))
  assert.deepEqual(ok(await actor.from('chat_messages').select('id').eq('workspace_id', workspace)), [])
}
denied(await messages(teammate.api, unassigned))
denied(await send(owner, project, 'Out of scope mention.', [external.id]))
denied(await teammate.api.rpc('mark_internal_chat_read', { ...args(project), p_message_id: teamMessage }))
ok(await teammate.api.rpc('mark_internal_chat_read', { ...args(project), p_message_id: projectMessage }))
assert((await list(teammate.api)).some((chat) => chat.project_id === project && !chat.unread))
assert((await list(teammate.api)).some((chat) => chat.workspace_id === workspace && !chat.project_id && chat.unread))
const alerts = async () => ok(await teammate.api.rpc('list_organization_notifications', {
  p_organization_id: org, p_tab: 'mentions',
})).rows.filter((notification) => notification.event_type === 'chat.mentioned')
assert.equal((await alerts()).length, 1)
assert.equal((await alerts())[0].payload.deep_link.id, String(projectMessage))
assert(!JSON.stringify(await alerts()).includes('entrance layout'))
ok(await owner.rpc('remove_workspace_member', { p_workspace_member_id: membership }))
denied(await messages(teammate.api, project))
assert.deepEqual(await alerts(), [])
console.log('PASS team and project isolation, retry, independent read state, scoped mentions and revocation')
writeFileSync(new URL('../../ops/.tmp/internal-messages-fixture.json', import.meta.url),
  JSON.stringify({ workspace, project, org, owner: fixture.people.owner.email, password: fixture.password, external: external.email }),
  { mode: 0o600 })
