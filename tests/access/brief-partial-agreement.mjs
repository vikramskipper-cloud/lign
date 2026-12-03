// Local-only: item decisions, dependencies, partial activation and scoped design end to end.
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
  ),
  v = {
    people: {
      client: {
        email: `partial-client-${Date.now()}@example.test`,
        userId: '',
        sh: '',
      },
    },
  }
const host = new URL(cfg.API_URL)
assert(
  ['localhost', '127.0.0.1'].includes(host.hostname) && host.port === '58321',
)
const opts = { auth: { persistSession: false, autoRefreshToken: false } },
  service = createClient(cfg.API_URL, cfg.SERVICE_ROLE_KEY, opts),
  ok = (r) => {
    assert.equal(r.error, null, r.error?.message)
    return r.data
  }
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
  stamp = Date.now()
const member = ok(
  await service
    .from('workspace_members')
    .select('id')
    .eq('workspace_id', f.wsA)
    .eq('user_id', f.people.senior.userId)
    .single(),
).id
const project = ok(
  await owner.rpc('create_project_with_client', {
    p_workspace_id: f.wsA,
    p_name: 'Reconciliation ' + stamp,
    p_lead_member_id: member,
    p_client_emails: [],
  }),
)[0].out_project_id
v.people.client.userId = ok(
  await service.auth.admin.createUser({
    email: v.people.client.email,
    password: f.password,
    email_confirm: true,
    user_metadata: { display_name: 'Partial agreement client' },
  }),
).user.id
const client = await login(v.people.client)
const invite = ok(
  await owner.rpc('invite_stakeholder', {
    p_workspace_id: f.wsA,
    p_project_id: project,
    p_email: v.people.client.email,
    p_display_name: 'Partial agreement client',
    p_role: 'approver',
  }),
)[0]
v.people.client.sh = invite.out_stakeholder_id
ok(
  await client.rpc('claim_stakeholder_invitation', {
    p_token: invite.out_token,
  }),
)
const participant = ok(
  await service
    .from('project_participants')
    .select('id')
    .eq('project_id', project)
    .eq('stakeholder_id', v.people.client.sh)
    .single(),
).id
const context = async (actor = owner, id = participant) =>
    ok(
      await actor.rpc('get_project_brief_readiness', {
        p_project_id: project,
        p_respondent_participant_id: id,
      }),
    ),
  read = async () =>
    ok(await owner.rpc('get_project_brief', { p_project_id: project }))
const lead = await login(f.people.senior)
const make = (id, title) => ({
  id,
  kind: 'mandatory',
  title,
  detail: 'Brief detail',
  priority: 'high',
  source: 'client',
  ownerProfileId: f.people.senior.userId,
  acceptance: 'Check the agreed drawing',
  resolution: '',
  appliesTo: 'Whole project',
  areaIds: [],
})
const document = {
  disciplines: [],
  fields: [
    {
      id: 'objective',
      label: 'Objective',
      help: '',
      answer: 'A coherent project',
    },
    { id: 'deliverables', label: 'Deliverables', help: '', answer: 'Drawings' },
  ],
  references: [],
  items: [
    make('keep', 'Keep this'),
    make('change', 'Seat eight'),
    make('retire', 'Retire this'),
    make('retain', 'Retain independently'),
    make('recreated-old', 'Recreated requirement'),
  ],
}
const save = async () =>
    ok(
      await owner.rpc('save_project_brief', {
        p_project_id: project,
        p_document: document,
        p_expected_version: (await read()).brief?.edit_version ?? 0,
        p_respondent_participant_id: participant,
      }),
    ),
  stage = async (action) => {
    if (action === 'request_agreement')
      ok(
        await owner.rpc('review_project_brief', {
          p_project_id: project,
          p_expected_version: (await read()).brief.edit_version,
        }),
      )
    return ok(
      await owner.rpc('transition_project_brief', {
        p_project_id: project,
        p_expected_version: (await read()).brief.edit_version,
        p_action: action,
      }),
    )
  }
document.items = [
  make('a', 'Accepted independent need'),
  make('b', 'Need rework'),
  { ...make('c', 'Dependent need'), dependencyIds: ['b'] },
]
for (const bad of [
  [{ ...make('x', 'X'), dependencyIds: ['x'] }],
  [{ ...make('x', 'X'), dependencyIds: ['missing'] }],
  [
    { ...make('x', 'X'), dependencyIds: ['y'] },
    { ...make('y', 'Y'), dependencyIds: ['x'] },
  ],
  [{ ...make('x', 'X'), dependencyIds: ['y', 'y'] }, make('y', 'Y')],
])
  assert(
    (
      await owner.rpc('save_project_brief', {
        p_project_id: project,
        p_document: { ...document, items: bad },
        p_expected_version: 0,
        p_respondent_participant_id: participant,
      })
    ).error,
  )
await save()
await stage('request_agreement')
let revision = (await read()).brief.current_revision_id
const items = async (actor = owner) =>
  ok(
    await actor.rpc('get_brief_item_agreements', {
      p_project_id: project,
      p_revision_id: revision,
    }),
  )
const decide = async (
  id,
  decision = 'agreed',
  actor = client,
  overrides = {},
) => {
  const row = (await items()).rows.find((r) => r.item.id === id)
  return actor.rpc('decide_brief_item', {
    p_project_id: project,
    p_revision_id: revision,
    p_item_id: id,
    p_expected_sequence: row.sequence,
    p_fingerprint: row.fingerprint,
    p_decision: decision,
    p_note: decision === 'changes_requested' ? 'Revise this need' : 'Accepted',
    p_confirm_context: true,
    ...overrides,
  })
}
const activate = async (id, actor = owner, overrides = {}) => {
  const row = (await items()).rows.find((r) => r.item.id === id)
  return actor.rpc('activate_accepted_brief_item', {
    p_project_id: project,
    p_revision_id: revision,
    p_item_id: id,
    p_expected_token: row.activationToken,
    p_acknowledge: true,
    ...overrides,
  })
}
assert((await decide('a', 'agreed', owner)).error)
assert((await items(outsider).catch(() => null)) === null)
assert(
  (await decide('a', 'agreed', client, { p_confirm_context: false })).error,
)
ok(await decide('a'))
ok(await decide('b', 'changes_requested'))
ok(await decide('c'))
assert.equal((await items()).agreedCount, 2)
assert.equal((await items()).eligibleCount, 1)
assert((await activate('b')).error)
assert((await activate('c')).error)
assert((await activate('a', client)).error)
assert((await activate('a', owner, { p_acknowledge: false })).error)
const req = ok(await activate('a'))
assert.equal(
  ok(await service.from('requirements').select('status').eq('id', req).single())
    .status,
  'active',
)
assert.equal((await read()).brief.status, 'awaiting_agreement')
assert((await decide('a', 'agreed', client, { p_expected_sequence: 0 })).error)
// A partial proposal requires activated accepted scope.
const proposal = {
  title: 'Partial proposal',
  summary: 'Accepted scope',
  scope: 'Only requirement A',
  budget: 'TBD',
  timing: 'Later',
  assumptions: 'Other items excluded',
  sections: [
    {
      id: 'concept-a',
      title: 'Accepted direction',
      concept: 'Draw the accepted need only',
      materials: 'Confirm during detailed design',
      areaId: null,
    },
  ],
  referenceIds: [],
  requirementIds: [req],
}
const proposalSave = async (doc = proposal, version = 0) =>
  owner.rpc('save_project_proposal', {
    p_project_id: project,
    p_document: doc,
    p_brief_revision_id: revision,
    p_respondent_id: participant,
    p_expected_version: version,
  })
ok(await proposalSave())
assert((await proposalSave({ ...proposal, requirementIds: [] }, 1)).error)
let prop = ok(
  await owner.rpc('get_project_proposal', { p_project_id: project }),
)
assert.equal(prop.agreedBriefs[0].partial, true)
const propStage = async (actor, action) => {
  const p = ok(
    await actor.rpc('get_project_proposal', { p_project_id: project }),
  )
  return actor.rpc('transition_project_proposal', {
    p_project_id: project,
    p_expected_version: p.working.edit_version,
    p_action: action,
    p_note: 'Review accepted subset only',
  })
}
const file = ok(
  await owner.rpc('reserve_planning_upload', {
    p_name: 'partial-proposal.txt',
    p_mime: 'text/plain',
    p_size: 16,
    p_reference_id: null,
    p_proposal_id: prop.working.id,
    p_expected_version: prop.working.edit_version,
  }),
)
ok(
  await owner.storage
    .from('project-planning')
    .upload(file.path, Buffer.from('Accepted scope A'), {
      contentType: 'text/plain',
    }),
)
ok(await owner.rpc('finalize_planning_upload', { p_file_id: file.id }))
ok(await propStage(owner, 'submit'))
ok(await propStage(lead, 'request_acceptance'))
prop = ok(await owner.rpc('get_project_proposal', { p_project_id: project }))
const pr = ok(
  await owner.rpc('get_proposal_revision', {
    p_revision_id: prop.currentRevisionId,
  }),
)
assert.equal(pr.snapshot.partialBriefScope.enabled, true)
assert.deepEqual(
  pr.snapshot.brief.document.items.map((i) => i.id),
  ['a'],
)
assert.equal(pr.snapshot.brief.decision, null)
assert(
  (
    await owner.from('design_assets').insert({
      project_id: project,
      workspace_id: f.wsA,
      name: 'Too early',
      created_by_profile_id: f.people.owner.userId,
    })
  ).error,
)
ok(
  await client.rpc('respond_project_proposal', {
    p_project_id: project,
    p_revision_id: prop.currentRevisionId,
    p_decision: 'accepted',
    p_note: 'Accept this subset',
  }),
)
const asset = {
  project_id: project,
  workspace_id: f.wsA,
  name: 'Accepted design',
  created_by_profile_id: f.people.owner.userId,
}
assert((await owner.from('design_assets').insert(asset)).error)
const a = ok(
  await owner
    .from('design_assets')
    .insert({
      ...asset,
      scope_proposal_revision_id: prop.currentRevisionId,
      accepted_requirement_ids: [req],
    })
    .select()
    .single(),
)
assert.equal(
  ok(
    await service
      .from('requirement_design_assets')
      .select('*')
      .eq('design_asset_id', a.id),
  ).length,
  1,
)
assert(
  (
    await service
      .from('requirement_design_assets')
      .delete()
      .eq('design_asset_id', a.id)
  ).error,
)
assert(
  (
    await owner
      .from('design_assets')
      .update({ accepted_requirement_ids: [] })
      .eq('id', a.id)
  ).error,
)
ok(
  await owner
    .from('design_assets')
    .update({ name: 'Accepted design updated' })
    .eq('id', a.id),
)
// Reopen without losing unchanged accepted items; targeted feedback survives.
ok(
  await client.rpc('submit_partial_brief_review', {
    p_project_id: project,
    p_revision_id: revision,
    p_expected_version: (await read()).brief.edit_version,
    p_note: 'Rework B; retain accepted items',
  }),
)
assert.equal((await read()).brief.status, 'draft')
assert.equal((await items()).agreedCount, 2)
document.items[1].title = 'Reworked need'
await save()
assert.equal(
  (await items()).rows.find((r) => r.item.id === 'a').status,
  'agreed',
)
assert.equal(
  (await items()).rows.find((r) => r.item.id === 'c').status,
  'pending',
)
await stage('request_agreement')
revision = (await read()).brief.current_revision_id
assert.equal((await items()).agreedCount, 1)
assert.equal(
  (await items()).rows.find((r) => r.item.id === 'a').origin,
  'carry',
)
// Linked canonical requirements are visible immediately in the new revision.
assert.equal(
  (await items()).rows.find((r) => r.item.id === 'a').existing.id,
  req,
)
assert((await activate('a')).error)
const req2 = ok(
  await activate('a', owner, {
    p_note:
      'Reviewed existing design and accepted proposal; reuse unchanged requirement',
  }),
)
assert.equal(req2, req)
ok(await decide('b'))
ok(await decide('c'))
assert.equal((await items()).agreedCount, 3)
assert.equal((await read()).brief.status, 'awaiting_agreement')
ok(
  await client.rpc('respond_project_brief', {
    p_project_id: project,
    p_revision_id: revision,
    p_decision: 'agreed',
    p_comment: 'All accepted',
  }),
)
assert.equal((await items()).wholeAgreed, true)
// A later whole-brief agreement must not silently expand a partial proposal.
assert.equal(
  ok(await owner.rpc('get_partial_design_scopes', { p_project_id: project }))
    .fullAllowed,
  false,
)
assert((await owner.from('design_assets').insert(asset)).error)
await stage('revise')
document.fields[0].answer = 'Changed global context'
await save()
assert.equal((await items()).agreedCount, 0)
await stage('request_agreement')
revision = (await read()).brief.current_revision_id
assert.equal((await items()).agreedCount, 0)
// Raw evidence remains immutable, including service access.
assert(
  (
    await service
      .from('brief_item_decisions')
      .update({ note: 'tampered' })
      .eq('project_id', project)
  ).error,
)
assert(
  (await client.from('brief_item_decisions').insert({ project_id: project }))
    .error,
)
console.log(
  'PASS partial agreement, dependencies, carry-forward, scoped proposal/design, roles and immutable evidence',
)
export {
  project,
  owner,
  client,
  lead,
  service,
  f,
  v,
  ok,
  read,
  stage,
  save,
  document,
  revision,
  items,
  req,
}
