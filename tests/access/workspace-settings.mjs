// Local-only synthetic organisations; no existing workspace is renamed or archived.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(
    new URL('../../app/package.json', import.meta.url),
  ),
  { createClient } = require('@supabase/supabase-js')
const cfg = JSON.parse(
    readFileSync(new URL('../../ops/.tmp/access-local.json', import.meta.url)),
  ),
  f = JSON.parse(
    readFileSync(
      new URL('../../ops/.tmp/planning-fixture.json', import.meta.url),
    ),
  )
assert(
  ['127.0.0.1', 'localhost'].includes(new URL(cfg.API_URL).hostname) &&
    new URL(cfg.API_URL).port === '58321',
)
const opts = { auth: { persistSession: false, autoRefreshToken: false } },
  ok = (r) => {
    assert.equal(r.error, null, r.error?.message)
    return r.data
  },
  service = createClient(cfg.API_URL, cfg.SERVICE_ROLE_KEY, opts)
async function login(person) {
  const c = createClient(cfg.API_URL, cfg.ANON_KEY, opts)
  ok(
    await c.auth.signInWithPassword({
      email: person.email,
      password: f.password,
    }),
  )
  return c
}
const owner = await login(f.people.owner),
  outsider = await login(f.people.outsider),
  anon = createClient(cfg.API_URL, cfg.ANON_KEY, opts),
  stamp = Date.now()
const org = ok(
  await service
    .from('organizations')
    .insert({ name: 'Navigation test ' + stamp, slug: 'navigation-' + stamp })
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
      activated_at: new Date().toISOString(),
    }),
)
const make = async (name) =>
  ok(
    await owner.rpc('create_workspace_team', {
      p_name: name,
      p_organization_id: org,
      p_lead_user_id: null,
      p_member_user_ids: [],
    }),
  )
const first = await make('Default studio'),
  second = await make('Archive candidate')
const read = async () =>
  ok(
    await owner.rpc('get_workspace_settings_directory', {
      p_organization_id: org,
    }),
  )
let d = await read()
assert.equal(d.defaultWorkspaceId, first)
assert.equal(d.workspaces.length, 2)
for (const actor of [outsider, anon])
  assert(
    (
      await actor.rpc('get_workspace_settings_directory', {
        p_organization_id: org,
      })
    ).error,
  )
const row = (id) => d.workspaces.find((w) => w.id === id)
const archive = (id, actor = owner, extra = {}) =>
  actor.rpc('archive_workspace_from_settings', {
    p_workspace_id: id,
    p_expected_updated_at: row(id).updatedAt,
    p_confirm: true,
    ...extra,
  })
assert((await archive(first)).error)
assert((await archive(second, outsider)).error)
assert((await archive(second, owner, { p_confirm: false })).error)
const before = ok(
  await service.from('workspaces').select('settings').eq('id', second).single(),
)
ok(
  await service
    .from('workspaces')
    .update({
      settings: { ...before.settings, preserve: 'workspace sentinel' },
    })
    .eq('id', second),
)
d = await read()
const baseline = ok(
  await service
    .from('workspace_members')
    .select('id,workspace_id,user_id,role,status')
    .in('workspace_id', [first, second])
    .order('id'),
)
const save = (extra) =>
  owner.rpc('save_workspace_settings', {
    p_workspace_id: second,
    p_expected_updated_at: row(second).updatedAt,
    p_name: 'Renamed synthetic studio',
    p_lead_user_id: f.people.owner.userId,
    p_make_default: true,
    ...extra,
  })
ok(await save())
assert((await save()).error)
d = await read()
assert.equal(d.defaultWorkspaceId, second)
assert.equal(row(second).name, 'Renamed synthetic studio')
assert.equal(row(second).leadUserId, f.people.owner.userId)
assert.equal(row(second).members, 1)
assert.equal(
  ok(
    await service
      .from('workspaces')
      .select('settings')
      .eq('id', second)
      .single(),
  ).settings.preserve,
  'workspace sentinel',
)
assert.deepEqual(
  ok(
    await service
      .from('workspace_members')
      .select('id,workspace_id,user_id,role,status')
      .in('workspace_id', [first, second])
      .order('id'),
  ),
  baseline,
)
assert((await archive(second)).error)
ok(
  await owner.rpc('save_workspace_settings', {
    p_workspace_id: first,
    p_expected_updated_at: row(first).updatedAt,
    p_name: 'Default studio',
    p_lead_user_id: f.people.owner.userId,
    p_make_default: true,
  }),
)
d = await read()
assert(
  (
    await archive(second, owner, {
      p_expected_updated_at: '2000-01-01T00:00:00Z',
    })
  ).error,
)
ok(await archive(second))
d = await read()
assert.equal(d.workspaces.length, 1)
assert.equal(d.defaultWorkspaceId, first)
assert.equal(
  ok(
    await service.from('workspaces').select('status').eq('id', second).single(),
  ).status,
  'archived',
)
const events = ok(
  await service
    .from('activity_events')
    .select('event_type')
    .eq('workspace_id', second),
)
assert(events.some((e) => e.event_type === 'workspace.settings_saved'))
assert(events.some((e) => e.event_type === 'workspace.archived_from_settings'))
console.log(
  'PASS default fallback, settings persistence, membership preservation, admin-only access, stale writes, confirmed archive and default protection',
)
export { owner, outsider, org, first, second, f, cfg, service, ok }
