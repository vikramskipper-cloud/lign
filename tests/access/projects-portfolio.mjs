// Local-only: pagination, role scoping and reversible project archives.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(
  new URL('../../app/package.json', import.meta.url),
)
const { createClient } = require('@supabase/supabase-js')
const read = (path) =>
  JSON.parse(readFileSync(new URL('../../ops/.tmp/' + path, import.meta.url)))
const config = read('access-local.json')
const fixture = read('planning-fixture.json')
const url = new URL(config.API_URL)
assert(
  ['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '58321',
)
const options = { auth: { persistSession: false, autoRefreshToken: false } }
const service = createClient(config.API_URL, config.SERVICE_ROLE_KEY, options)
const ok = ({ data, error }) => {
  assert.equal(error, null, error?.message)
  return data
}
async function login(person) {
  const api = createClient(config.API_URL, config.ANON_KEY, options)
  ok(
    await api.auth.signInWithPassword({
      email: person.email,
      password: fixture.password,
    }),
  )
  return api
}
const [owner, junior, outsider] = await Promise.all([
  login(fixture.people.owner),
  login(fixture.people.junior),
  login(fixture.people.outsider),
])
const label = 'Portfolio ' + Date.now()
const code = 'P' + Date.now()
const rows = ok(
  await service
    .from('projects')
    .insert(
      Array.from({ length: 19 }, (_, i) => ({
        workspace_id: fixture.wsA,
        name: label + ' ' + (i + 1),
        slug: label.toLowerCase().replace(' ', '-') + '-' + (i + 1),
        status: i === 0 ? 'on_hold' : i === 1 ? 'closed' : 'active',
        code: i === 0 ? code : i === 1 ? 'C' + code : null,
      })),
    )
    .select('id,status,name'),
)
const held = rows.find((row) => row.status === 'on_hold')
const closed = rows.find((row) => row.status === 'closed')
const member = ok(
  await service
    .from('workspace_members')
    .select('id')
    .eq('workspace_id', fixture.wsA)
    .eq('user_id', fixture.people.junior.userId)
    .single(),
).id
ok(
  await owner.rpc('add_project_participant', {
    p_project_id: held.id,
    p_workspace_member_id: member,
    p_stakeholder_id: null,
    p_role: 'contributor',
  }),
)
const list = async (api, options = {}) =>
  ok(
    await api.rpc('list_studio_projects', {
      p_org_id: fixture.orgId,
      p_workspace_id: fixture.wsA,
      p_search: label,
      p_status: 'all',
      ...options,
    }),
  )
const describe = async (api, ids) =>
  ok(
    await api.rpc('get_studio_project_list_details', {
      p_org_id: fixture.orgId,
      p_project_ids: ids,
    }),
  )

const first = await list(owner)
const second = await list(owner, { p_page: 2 })
assert.equal(first.total, 19)
assert.equal(first.pages, 2)
assert.equal(first.rows.length, 15)
assert.equal(second.rows.length, 4)
assert.equal(
  new Set([...first.rows, ...second.rows].map(({ id }) => id)).size,
  19,
)
assert.deepEqual(first.counts, {
  all: 19,
  active: 17,
  on_hold: 1,
  closed: 1,
  archived: 0,
})
assert.equal(
  (await list(owner, { p_search: code.toLowerCase(), p_status: 'on_hold' }))
    .rows[0].id,
  held.id,
)
assert.equal((await list(owner, { p_status: 'closed', p_page: 999 })).page, 1)
assert.equal((await list(owner, { p_workspace_id: fixture.wsB })).total, 0)
assert.deepEqual(
  (await list(junior)).rows.map(({ id }) => id),
  [held.id],
)
assert.deepEqual((await list(outsider)).rows, [])
assert.deepEqual(await describe(outsider, [held.id]), {})
assert.deepEqual(Object.keys(await describe(junior, [held.id, closed.id])), [
  held.id,
])
assert.equal(
  (await describe(owner, [closed.id]))[closed.id].phase,
  'Requirements & references',
)
assert.equal(
  (
    await describe(
      owner,
      first.rows.map(({ id }) => id),
    )
  )[first.rows[0].id].actions.at(0).kind,
  'brief',
)

const leadMember = ok(await service.from('workspace_members').select('id')
  .eq('workspace_id', fixture.wsA).eq('user_id', fixture.people.owner.userId).single()).id
ok(await owner.rpc('add_project_participant', {
  p_project_id: held.id, p_workspace_member_id: leadMember, p_stakeholder_id: null, p_role: 'lead',
}))
ok(await service.from('project_briefs').insert({
  project_id: held.id, workspace_id: fixture.wsA, created_by: fixture.people.owner.userId,
  document: { disciplines: ['architecture'], fields: [], items: [], references: [] },
}))
const filteredArgs = {
  p_org_id: fixture.orgId, p_workspace_id: fixture.wsA, p_search: label,
  p_status: 'all', p_page: 9, p_lead: fixture.people.owner.userId, p_type: 'architecture',
}
const filtered = ok(await owner.rpc('list_studio_projects_filtered', filteredArgs))
assert.equal(filtered.total, 1)
assert.equal(filtered.page, 1)
assert.equal(filtered.counts.on_hold, 1)
assert.deepEqual(filtered.rows.map(({ id }) => id), [held.id])
assert(filtered.filters.leads.some(({ id }) => id === fixture.people.owner.userId))
assert(filtered.filters.types.includes('architecture'))
assert.equal(ok(await owner.rpc('list_studio_projects_filtered', { ...filteredArgs, p_type: 'interiors' })).total, 0)
assert.equal(ok(await outsider.rpc('list_studio_projects_filtered', filteredArgs)).total, 0)

const allStudio = await list(owner, { p_workspace_id: null, p_search: '' })
assert(allStudio.total >= 19)
console.log(
  'PASS paginated studio list with ' +
    allStudio.total +
    ' visible projects, search, status counts, lead/action data and role scoping',
)

for (const row of [held, closed]) {
  ok(
    await owner
      .from('projects')
      .update({ status: 'archived', archived_at: new Date().toISOString() })
      .eq('id', row.id)
      .select('id')
      .single(),
  )
}
assert.equal((await list(owner)).total, 17)
const archived = await list(owner, { p_status: 'archived' })
assert.deepEqual(
  archived.rows.map(({ id }) => id).sort(),
  [held.id, closed.id].sort(),
)
assert.deepEqual((await list(junior, { p_status: 'archived' })).rows, [])
assert.deepEqual(await describe(junior, [held.id]), {})
const denied = await junior.rpc('restore_archived_project', {
  p_project_id: held.id,
})
assert.equal(denied.error?.code, '42501')
ok(
  await service.from('projects').insert({
    workspace_id: fixture.wsA,
    name: 'Reused code',
    slug: 'reused-' + held.id,
    code,
  }),
)
const result = ok(
  await owner.rpc('restore_archived_project', { p_project_id: held.id }),
)
assert.deepEqual(result, { code: code + '2', codeChanged: true })
assert.equal((await list(owner, { p_status: 'on_hold' })).rows[0].id, held.id)
assert.equal(
  ok(await owner.rpc('restore_archived_project', { p_project_id: closed.id }))
    .codeChanged,
  false,
)
assert.equal((await list(owner, { p_status: 'closed' })).rows[0].id, closed.id)
assert.deepEqual((await list(owner, { p_status: 'archived' })).rows, [])

const legacy = ok(
  await service
    .from('projects')
    .insert({
      workspace_id: fixture.wsA,
      name: label + ' old archive',
      slug: 'old-' + held.id,
      status: 'archived',
      archived_at: new Date().toISOString(),
    })
    .select('id')
    .single(),
).id
ok(await owner.rpc('restore_archived_project', { p_project_id: legacy }))
assert(
  (
    await list(owner, { p_status: 'active', p_search: label + ' old archive' })
  ).rows.some(({ id }) => id === legacy),
)
console.log(
  'PASS archive permissions, original statuses, reused code recovery and legacy archive fallback',
)


const reopen = (api, reason) => api.rpc('reopen_project', {
  p_project_id: closed.id,
  p_reason: reason,
})
assert.equal((await reopen(junior, 'Not permitted')).error?.code, '42501')
assert.equal((await reopen(owner, '   ')).error?.code, '22023')
assert.equal((await reopen(owner, 'x'.repeat(501))).error?.code, '22023')
const direct = await owner.from('projects').update({ status: 'active' })
  .eq('id', closed.id).select('id').single()
assert.equal(direct.error?.code, '23514')
assert.equal((await list(owner, { p_status: 'closed' })).rows[0].id, closed.id)
const attempts = await Promise.all([
  reopen(owner, '  Client requested a late revision  '),
  reopen(owner, '  Client requested a late revision  '),
])
assert.equal(attempts.filter((attempt) => !attempt.error).length, 1)
assert.equal(attempts.find((attempt) => attempt.error).error.code, '23514')
assert.equal((await list(owner, { p_search: closed.name, p_status: 'active' })).rows[0].id, closed.id)
const event = ok(await service.from('activity_events')
  .select('actor_profile_id, occurred_at, payload')
  .eq('project_id', closed.id).eq('event_type', 'project.reopened').single())
assert.equal(event.actor_profile_id, fixture.people.owner.userId)
assert(event.occurred_at)
assert.deepEqual(event.payload, { reason: 'Client requested a late revision' })
console.log('PASS scoped reopen permissions, required reason, concurrent requests and activity record')
