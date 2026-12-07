// Local-only. All account and contact details in this test are synthetic.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(
  new URL('../../app/package.json', import.meta.url),
)
const { createClient } = require('@supabase/supabase-js')
const read = (file) =>
  JSON.parse(readFileSync(new URL('../../ops/.tmp/' + file, import.meta.url)))
const cfg = read('./access-local.json')
const f = read('./planning-fixture.json')
const url = new URL(cfg.API_URL)
assert.equal(url.hostname, '127.0.0.1')
assert.equal(url.port, '58321')
const opts = { auth: { persistSession: false, autoRefreshToken: false } }
const db = (key = cfg.ANON_KEY) => createClient(cfg.API_URL, key, opts)
const service = db(cfg.SERVICE_ROLE_KEY)
const client = db()
const owner = db()
const ok = ({ data, error }) => {
  assert.equal(error, null, error?.message)
  return data
}
const stamp = Date.now()
const email = 'access-audit-' + stamp + '@example.test'
const user = ok(
  await service.auth.admin.createUser({
    email,
    password: f.password,
    email_confirm: true,
  }),
).user
ok(
  await owner.auth.signInWithPassword({
    email: f.people.owner.email,
    password: f.password,
  }),
)
ok(await client.auth.signInWithPassword({ email, password: f.password }))
const org = ok(
  await service
    .from('organizations')
    .insert({ name: 'Audit studio ' + stamp, slug: 'audit-studio-' + stamp })
    .select('id')
    .single(),
).id
ok(
  await service
    .from('organization_members')
    .insert({
      organization_id: org,
      user_id: f.people.owner.userId,
      role: 'owner',
      status: 'active',
    }),
)
const ws = ok(
  await owner.rpc('create_workspace_team', {
    p_organization_id: org,
    p_name: 'Audit workspace',
  }),
)
const contact = {
  client_contact_name: 'Synthetic private contact',
  client_email: 'contact-audit@example.test',
  client_phone: '5550101',
}
const visible = ok(
  await service
    .from('projects')
    .insert({
      workspace_id: ws,
      name: 'Shared audit project',
      slug: 'shared-audit-project',
      ...contact,
    })
    .select('id')
    .single(),
).id
const unrelated = ok(
  await service
    .from('projects')
    .insert({
      workspace_id: ws,
      name: 'Unrelated audit project',
      slug: 'unrelated-audit-project',
    })
    .select('id')
    .single(),
).id
const library = ok(
  await service
    .from('library_collections')
    .select('id')
    .eq('organization_id', f.orgId)
    .limit(1),
)
const invited = ok(
  await owner.rpc('invite_project_participant', {
    p_workspace_id: ws,
    p_project_id: visible,
    p_email: email,
    p_role: 'reviewer',
  }),
)[0]
const identity = ok(
  await client.rpc('claim_stakeholder_invitation', {
    p_token: invited.out_token,
  }),
)
assert.deepEqual(
  ok(
    await client
      .from('organization_members')
      .select('organization_id')
      .eq('user_id', user.id),
  ),
  [],
)
assert.deepEqual(
  ok(await client.from('projects').select('id').eq('id', unrelated)),
  [],
)
assert.deepEqual(
  ok(
    await client.from('workspace_members').select('id').eq('workspace_id', ws),
  ),
  [],
)
assert.equal(
  (
    await client.rpc('get_overview_hub', {
      p_organization_id: org,
      p_personal: false,
    })
  ).error?.code,
  '42501',
)
assert.equal(
  (
    await client.rpc('can_open_internal_chat', {
      p_workspace_id: ws,
      p_project_id: visible,
    })
  ).data,
  false,
)
const projects = ok(await client.rpc('list_my_shared_projects'))
assert.deepEqual(
  projects.map(({ project_id }) => project_id),
  [visible],
)
assert.equal(
  (
    await client.rpc('get_overview_hub', {
      p_organization_id: org,
      p_personal: true,
    })
  ).error?.code,
  '42501',
)
assert.equal(
  (await client.rpc('list_studio_projects', { p_org_id: org, p_status: 'all' }))
    .error?.code,
  '42501',
)
assert.deepEqual(
  ok(
    await client.rpc('get_studio_project_list_details', {
      p_org_id: org,
      p_project_ids: [visible],
    }),
  ),
  {},
)
ok(
  await service.from('organization_members').insert({
    organization_id: f.orgId,
    user_id: user.id,
    role: 'member',
    status: 'active',
  }),
)
assert.equal(
  (await client.rpc('list_studio_projects', { p_org_id: org, p_status: 'all' }))
    .error?.code,
  '42501',
)
const contactColumns = 'client_contact_name,client_email,client_phone'
assert.equal(
  (
    await client
      .from('projects')
      .select(contactColumns)
      .eq('id', visible)
      .single()
  ).error?.code,
  '42501',
)
assert.deepEqual(
  ok(
    await client
      .from('project_directory')
      .select(contactColumns)
      .eq('id', visible)
      .single(),
  ),
  {
    client_contact_name: null,
    client_email: null,
    client_phone: null,
  },
)
assert.deepEqual(
  ok(
    await owner
      .from('project_directory')
      .select(contactColumns)
      .eq('id', visible)
      .single(),
  ),
  contact,
)
assert.deepEqual(
  ok(await client.from('project_directory').select('id').eq('id', unrelated)),
  [],
)
assert.deepEqual(
  ok(
    await client
      .from('library_collections')
      .select('id')
      .eq('organization_id', org),
  ),
  [],
)
if (library.length)
  assert.deepEqual(
    ok(
      await client
        .from('library_collections')
        .select('id')
        .eq('id', library[0].id),
    ),
    [],
  )
assert.equal(
  ok(await client.from('workspaces').select('id').eq('id', ws).single()).id,
  ws,
)
assert.equal(
  ok(await client.rpc('get_project_overview', { p_project_id: visible }))
    .projectId,
  visible,
)
console.log(
  'PASS external project access with private contacts, studio APIs, library, workspace roster and internal chat denied',
)
const secondInvite = ok(
  await owner.rpc('invite_project_participant', {
    p_workspace_id: ws,
    p_project_id: unrelated,
    p_email: email,
    p_role: 'observer',
  }),
)[0]
assert.equal(secondInvite.out_stakeholder_id, identity)
const participant = ok(
  await service
    .from('project_participants')
    .select('id')
    .eq('project_id', visible)
    .eq('stakeholder_id', identity)
    .single(),
).id
ok(
  await owner.rpc('remove_project_participant', {
    p_participant_id: participant,
  }),
)
assert.deepEqual(
  ok(await client.rpc('list_my_shared_projects')).map(
    (project) => project.project_id,
  ),
  [unrelated],
)
assert.equal(
  ok(await client.from('workspaces').select('id').eq('id', ws).single()).id,
  ws,
)
assert.deepEqual(
  ok(await client.from('projects').select('id').eq('id', visible)),
  [],
)
assert.equal(
  (await client.rpc('get_project_overview', { p_project_id: visible })).error
    ?.code,
  '42501',
)
const secondParticipant = ok(
  await service
    .from('project_participants')
    .select('id')
    .eq('project_id', unrelated)
    .eq('stakeholder_id', identity)
    .single(),
).id
ok(
  await owner.rpc('remove_project_participant', {
    p_participant_id: secondParticipant,
  }),
)
assert.deepEqual(ok(await client.rpc('list_my_shared_projects')), [])
assert.deepEqual(
  ok(await client.from('workspaces').select('id').eq('id', ws)),
  [],
)
assert.equal(
  ok(
    await client
      .from('stakeholders')
      .select('status')
      .eq('id', identity)
      .single(),
  ).status,
  'active',
)
console.log(
  'PASS revocation hides workspace metadata while retaining the reusable stakeholder identity',
)
