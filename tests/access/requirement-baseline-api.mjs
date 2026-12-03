// Local-only header/Overview redesign. Gates, sign-offs and sharing use real existing APIs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(
    new URL('../../app/package.json', import.meta.url),
  ),
  { createClient } = require('@supabase/supabase-js'),
  cfg = JSON.parse(
    readFileSync(new URL('../../ops/.tmp/access-local.json', import.meta.url)),
  ),
  f = JSON.parse(
    readFileSync(
      new URL('../../ops/.tmp/planning-fixture.json', import.meta.url),
    ),
  ),
  v = JSON.parse(
    readFileSync(
      new URL('../../ops/.tmp/version-sharing-fixture.json', import.meta.url),
    ),
  )
const host = new URL(cfg.API_URL)
assert(
  ['127.0.0.1', 'localhost'].includes(host.hostname) && host.port === '58321',
)
const opts = { auth: { persistSession: false, autoRefreshToken: false } },
  service = createClient(cfg.API_URL, cfg.SERVICE_ROLE_KEY, opts),
  ok = (r) => {
    assert.equal(r.error, null, r.error?.message)
    return r.data
  },
  stamp = Date.now()
async function apiFor(person) {
  const c = createClient(cfg.API_URL, cfg.ANON_KEY, opts)
  ok(
    await c.auth.signInWithPassword({
      email: person.email,
      password: f.password,
    }),
  )
  return c
}
const ownerApi = await apiFor(f.people.owner),
  leadApi = await apiFor(f.people.senior),
  clientApi = await apiFor(v.people.client),
  viewerApi = await apiFor(v.people.viewer)
const org = ok(
  await service
    .from('organizations')
    .insert({
      name: 'Baseline API studio ' + stamp,
      slug: 'baseline-api-' + stamp,
    })
    .select('id')
    .single(),
).id
for (const [person, role] of [
  [f.people.owner, 'owner'],
  [f.people.senior, 'member'],
])
  ok(
    await service.from('organization_members').insert({
      organization_id: org,
      user_id: person.userId,
      role,
      status: 'active',
      activated_at: new Date().toISOString(),
    }),
  )
const workspace = ok(
    await ownerApi.rpc('create_workspace_team', {
      p_organization_id: org,
      p_name: 'Residential studio',
      p_lead_user_id: f.people.senior.userId,
      p_member_user_ids: [],
    }),
  ),
  leadMember = ok(
    await service
      .from('workspace_members')
      .select('id')
      .eq('workspace_id', workspace)
      .eq('user_id', f.people.senior.userId)
      .single(),
  ).id
async function create(name, code) {
  return ok(
    await ownerApi.rpc('create_project_with_client', {
      p_workspace_id: workspace,
      p_name: name,
      p_code: code,
      p_lead_member_id: leadMember,
    }),
  )[0].out_project_id
}
const project = await create('Requirement baseline test', 'BASE')
const invite = ok(
  await ownerApi.rpc('invite_project_participant', {
    p_workspace_id: workspace,
    p_project_id: project,
    p_email: v.people.client.email,
    p_role: 'approver',
    p_display_name: 'Client',
  }),
)[0]
ok(
  await clientApi.rpc('claim_stakeholder_invitation', {
    p_token: invite.out_token,
  }),
)
const respondent = ok(
  await service
    .from('project_participants')
    .select('id')
    .eq('project_id', project)
    .eq('stakeholder_id', invite.out_stakeholder_id)
    .single(),
).id
const request = ok(
  await ownerApi.rpc('create_requirement_with_areas', {
    p_project_id: project,
    p_workspace_id: workspace,
    p_title: 'Entrance clearance',
    p_status: 'draft',
    p_description: 'Existing site detail\n\nAcceptance: Measure clear width',
  }),
)[0].out_requirement_id
const read = async () =>
  ok(await ownerApi.rpc('get_project_brief', { p_project_id: project }))
const evidence = async () =>
  ok(
    await ownerApi.rpc('get_requirement_brief_baselines', {
      p_project_id: project,
    }),
  )
const initial = {
  disciplines: [],
  fields: [
    {
      id: 'objective',
      label: 'Objective',
      help: '',
      answer: 'An accessible studio',
    },
    {
      id: 'deliverables',
      label: 'Deliverables',
      help: '',
      answer: 'Plans and specifications',
    },
  ],
  items: [],
  references: [],
}
const before = await evidence()
assert.equal(before.length, 0)
ok(
  await ownerApi.rpc('include_requirement_in_brief', {
    p_requirement_id: request,
    p_expected_version: 0,
    p_initial_document: initial,
  }),
)
let brief = await read(),
  item = brief.brief.document.items[0]
assert.equal(item.title, 'Entrance clearance')
assert.equal(item.acceptance, 'Measure clear width')
assert.equal((await evidence())[0].included, true)
let denied = await ownerApi.rpc('edit_requirement', {
  p_requirement_id: request,
  p_status: 'active',
  p_priority: null,
})
assert.equal(denied.error?.code, '23514')
ok(
  await ownerApi.rpc('edit_requirement', {
    p_requirement_id: request,
    p_title: 'Accessible entrance clearance',
    p_description: 'Updated detail\n\nAcceptance: Measure 1000 mm clear width',
    p_priority: null,
  }),
)
brief = await read()
assert.equal(
  brief.brief.document.items[0].title,
  'Accessible entrance clearance',
)
assert.equal(
  brief.brief.document.items[0].acceptance,
  'Measure 1000 mm clear width',
)
assert.equal(brief.brief.document.fields[0].answer, 'An accessible studio')
ok(
  await ownerApi.rpc('include_requirement_in_brief', {
    p_requirement_id: request,
    p_expected_version: brief.brief.edit_version,
  }),
)
brief = await read()
assert.equal(brief.brief.document.items.length, 1)
ok(
  await ownerApi.rpc('save_project_brief', {
    p_project_id: project,
    p_document: brief.brief.document,
    p_expected_version: brief.brief.edit_version,
    p_respondent_participant_id: respondent,
  }),
)
brief = await read()
// Readiness must be enforced even when a client bypasses the UI.
assert.equal(
  (
    await ownerApi.rpc('transition_project_brief', {
      p_project_id: project,
      p_expected_version: brief.brief.edit_version,
      p_action: 'request_agreement',
    })
  ).error?.code,
  '23514',
)
ok(
  await ownerApi.rpc('add_project_brief_note', {
    p_project_id: project,
    p_body: 'Clarify the entrance dimension',
  }),
)
assert.equal(
  ok(
    await ownerApi.rpc('get_project_brief_readiness', {
      p_project_id: project,
      p_respondent_participant_id: respondent,
    }),
  ).openClarifications,
  1,
)
let notes = (await read()).notes
ok(
  await ownerApi.rpc('add_project_brief_note', {
    p_project_id: project,
    p_body:
      'LIGN_BRIEF_THREAD_V1\n' +
      JSON.stringify({
        resolves: notes.at(-1).id,
        text: 'Dimension confirmed',
      }),
  }),
)
const comment = ok(
  await ownerApi
    .from('comments')
    .insert({
      workspace_id: workspace,
      author_profile_id: f.people.owner.userId,
      target_requirement_id: request,
      body: 'Confirm the clear opening',
    })
    .select('id')
    .single(),
)
assert.equal(
  ok(await ownerApi.from('comments').select('id').eq('id', comment.id)).length,
  1,
)
assert.equal(
  (
    await ownerApi.from('comments').insert({
      workspace_id: workspace,
      author_profile_id: v.people.client.userId,
      target_requirement_id: request,
      body: 'Forged actor',
    })
  ).error?.code,
  '42501',
)
ok(
  await ownerApi.rpc('review_project_brief', {
    p_project_id: project,
    p_expected_version: brief.brief.edit_version,
  }),
)
ok(
  await ownerApi.rpc('transition_project_brief', {
    p_project_id: project,
    p_expected_version: brief.brief.edit_version,
    p_action: 'request_agreement',
  }),
)
brief = await read()
const revision = brief.brief.current_revision_id
assert.equal((await evidence())[0].agreed, false)
ok(
  await clientApi.rpc('respond_project_brief', {
    p_project_id: project,
    p_revision_id: revision,
    p_decision: 'agreed',
    p_comment: 'Agreed',
  }),
)
let record = (await evidence())[0]
assert.equal(record.agreed, true)
assert.equal(record.eligible, true)
const countBefore = ok(
  await service.from('requirements').select('id').eq('project_id', project),
).length
ok(
  await ownerApi.rpc('apply_requirement_brief_baseline', {
    p_requirement_id: request,
    p_revision_id: revision,
    p_expected_token: record.token,
    p_note: 'Compared the agreed brief and working requirement.',
  }),
)
assert.equal(
  ok(await service.from('requirements').select('id').eq('project_id', project))
    .length,
  countBefore,
)
assert.equal(
  ok(
    await service
      .from('requirements')
      .select('status')
      .eq('id', request)
      .single(),
  ).status,
  'active',
)
record = (await evidence())[0]
assert.equal(record.applied, true)
assert.equal(record.changed, false)
ok(
  await ownerApi.rpc('edit_requirement', {
    p_requirement_id: request,
    p_title: 'New working clearance',
    p_priority: null,
  }),
)
record = (await evidence())[0]
assert.equal(record.changed, true)
assert.equal(
  ok(
    await service
      .from('project_brief_revisions')
      .select('document')
      .eq('id', revision)
      .single(),
  ).document.items[0].title,
  'Accessible entrance clearance',
)
brief = await read()
ok(
  await ownerApi.rpc('transition_project_brief', {
    p_project_id: project,
    p_expected_version: brief.brief.edit_version,
    p_action: 'revise',
  }),
)
brief = await read()
assert.equal(brief.brief.document.items[0].title, 'New working clearance')
assert.equal((await outsiderCheck()).error?.code, '42501')

// Private discussion content and forged parent/actor references stay protected.
assert.equal(
  ok(await clientApi.from('comments').select('id').eq('id', comment.id)).length,
  0,
)
const otherProject = await create('Other private project', 'OTHER')
const otherRequirement = ok(
  await ownerApi.rpc('create_requirement_with_areas', {
    p_project_id: otherProject,
    p_workspace_id: workspace,
    p_title: 'Unrelated requirement',
    p_status: 'draft',
  }),
)[0].out_requirement_id
assert.equal(
  (
    await ownerApi
      .from('comments')
      .insert({
        workspace_id: workspace,
        author_profile_id: f.people.owner.userId,
        target_requirement_id: otherRequirement,
        parent_comment_id: comment.id,
        body: 'Wrong discussion parent',
      })
  ).error?.code,
  '42501',
)
// Spaces: nested moves preserve IDs, measurements and inherited scope.
const space = async (name, parent = null) =>
  ok(
    await ownerApi.rpc('save_project_area', {
      p_project_id: project,
      p_name: name,
      p_parent_id: parent,
    }),
  )
const a = await space('Front'),
  b = await space('Kitchen'),
  child = await space('Counter', a)
assert.equal(
  (
    await ownerApi.rpc('move_project_space', {
      p_area_id: a,
      p_parent_id: child,
    })
  ).error?.code,
  '23514',
)
ok(
  await ownerApi.rpc('move_project_space', {
    p_area_id: child,
    p_parent_id: b,
  }),
)
ok(
  await ownerApi.rpc('save_project_space_details', {
    p_area_id: child,
    p_area_value: 22,
    p_area_unit: 'm²',
    p_dimensions: '4 × 5.5 m',
    p_notes: 'Retain service connection',
  }),
)
let spaces = ok(
  await ownerApi.rpc('get_project_areas', { p_project_id: project }),
).areas
assert.equal(spaces.find((x) => x.id === child).path, 'Kitchen / Counter')
ok(
  await ownerApi.rpc('reorder_project_spaces', {
    p_project_id: project,
    p_area_ids: [b, child, a],
  }),
)
assert.equal(
  ok(await leadApi.rpc('get_project_areas', { p_project_id: project })).areas[0]
    .id,
  b,
)
ok(
  await ownerApi.rpc('set_requirement_areas', {
    p_requirement_id: request,
    p_area_ids: [b],
  }),
)
ok(await ownerApi.rpc('delete_project_space', { p_area_id: b }))
spaces = ok(
  await ownerApi.rpc('get_project_areas', { p_project_id: project }),
).areas
assert.equal(spaces.find((x) => x.id === child).parent_area_id, null)
assert.equal(
  ok(await ownerApi.rpc('get_requirement_areas', { p_requirement_id: request }))
    .areas.length,
  0,
)
assert.equal(spaces.find((x) => x.id === child).area_value, 22)
// A duplicate child name aborts deletion and every related move atomically.
const holder = await space('Holder'),
  clash = await space('Clash', holder),
  duplicate = await space('Clash')
assert.equal(
  (await ownerApi.rpc('delete_project_space', { p_area_id: holder })).error
    ?.code,
  '23505',
)
assert.equal(
  ok(
    await ownerApi.rpc('get_project_areas', { p_project_id: project }),
  ).areas.find((x) => x.id === clash).parent_area_id,
  holder,
)

// Two client approvers must independently agree, including item-level decisions.
const secondInvite = ok(
  await ownerApi.rpc('invite_project_participant', {
    p_workspace_id: workspace,
    p_project_id: project,
    p_email: v.people.viewer.email,
    p_role: 'approver',
    p_display_name: 'Second client',
  }),
)[0]
ok(
  await viewerApi.rpc('claim_stakeholder_invitation', {
    p_token: secondInvite.out_token,
  }),
)
const second = ok(
  await service
    .from('project_participants')
    .select('id')
    .eq('project_id', project)
    .eq('stakeholder_id', secondInvite.out_stakeholder_id)
    .single(),
).id
brief = await read()
ok(
  await ownerApi.rpc('save_project_brief_with_approvers', {
    p_project_id: project,
    p_document: brief.brief.document,
    p_expected_version: brief.brief.edit_version,
    p_approver_ids: [respondent, second],
  }),
)
brief = await read()
ok(
  await ownerApi.rpc('review_project_brief', {
    p_project_id: project,
    p_expected_version: brief.brief.edit_version,
  }),
)
ok(
  await ownerApi.rpc('save_project_space_details', {
    p_area_id: child,
    p_area_value: 23,
    p_area_unit: 'm²',
    p_dimensions: 'Updated site survey',
    p_notes: 'Retain service connection',
  }),
)
assert.equal(
  (
    await ownerApi.rpc('transition_project_brief', {
      p_project_id: project,
      p_expected_version: brief.brief.edit_version,
      p_action: 'request_agreement',
    })
  ).error?.code,
  '23514',
)
ok(
  await ownerApi.rpc('review_project_brief', {
    p_project_id: project,
    p_expected_version: brief.brief.edit_version,
  }),
)
ok(
  await ownerApi.rpc('transition_project_brief', {
    p_project_id: project,
    p_expected_version: brief.brief.edit_version,
    p_action: 'request_agreement',
  }),
)
brief = await read()
let multi = brief.brief.current_revision_id
assert.equal(brief.revisions[0].approvals.length, 2)
assert.equal(
  brief.revisions[0].document.spaces.find((x) => x.id === child).area,
  23,
)
const itemId = brief.revisions[0].document.items[0].id
const items = async (api) =>
  ok(
    await api.rpc('get_brief_item_agreements', {
      p_project_id: project,
      p_revision_id: multi,
    }),
  )
const vote = async (api, decision = 'agreed', note = '') => {
  const item = (await items(api)).rows[0]
  return api.rpc('decide_brief_item', {
    p_project_id: project,
    p_revision_id: multi,
    p_item_id: itemId,
    p_expected_sequence: item.sequence,
    p_fingerprint: item.fingerprint,
    p_decision: decision,
    p_note: note,
    p_confirm_context: true,
  })
}
ok(await vote(clientApi))
assert.equal((await items(ownerApi)).rows[0].status, 'pending')
assert.equal((await items(ownerApi)).rows[0].agreedApprovers, 1)
ok(await vote(viewerApi))
assert.equal((await items(ownerApi)).rows[0].status, 'agreed')
ok(
  await clientApi.rpc('respond_project_brief', {
    p_project_id: project,
    p_revision_id: multi,
    p_decision: 'agreed',
  }),
)
assert.equal((await read()).brief.status, 'awaiting_agreement')
assert.equal(
  ok(await clientApi.rpc('get_project_brief', { p_project_id: project }))
    .canRespond,
  false,
)
assert.equal(
  (
    await clientApi.rpc('respond_project_brief', {
      p_project_id: project,
      p_revision_id: multi,
      p_decision: 'agreed',
    })
  ).error?.code,
  '42501',
)
ok(
  await viewerApi.rpc('respond_project_brief', {
    p_project_id: project,
    p_revision_id: multi,
    p_decision: 'agreed',
  }),
)
brief = await read()
assert.equal(brief.brief.status, 'agreed')
assert.equal(
  brief.revisions[0].approvals.filter((x) => x.decision === 'agreed').length,
  2,
)
// Changed content invalidates carried item approval; a single rejection reopens.
ok(
  await ownerApi.rpc('transition_project_brief', {
    p_project_id: project,
    p_expected_version: brief.brief.edit_version,
    p_action: 'revise',
  }),
)
ok(
  await ownerApi.rpc('edit_requirement', {
    p_requirement_id: request,
    p_title: 'Revised entrance clearance',
    p_priority: null,
  }),
)
brief = await read()
ok(
  await ownerApi.rpc('review_project_brief', {
    p_project_id: project,
    p_expected_version: brief.brief.edit_version,
  }),
)
ok(
  await ownerApi.rpc('transition_project_brief', {
    p_project_id: project,
    p_expected_version: brief.brief.edit_version,
    p_action: 'request_agreement',
  }),
)
multi = (await read()).brief.current_revision_id
assert.equal((await items(ownerApi)).rows[0].status, 'pending')
ok(
  await clientApi.rpc('respond_project_brief', {
    p_project_id: project,
    p_revision_id: multi,
    p_decision: 'agreed',
  }),
)
ok(
  await viewerApi.rpc('respond_project_brief', {
    p_project_id: project,
    p_revision_id: multi,
    p_decision: 'changes_requested',
    p_comment: 'Rework the entrance width',
  }),
)
assert.equal((await read()).brief.status, 'draft')
console.log(
  'PASS canonical requirements, readiness enforcement, private comments, nested/shared/atomic spaces, unanimous whole/item approval, revisions and tenancy',
)
async function outsiderCheck() {
  const u = createClient(cfg.API_URL, cfg.ANON_KEY, opts)
  ok(
    await u.auth.signInWithPassword({
      email: f.people.outsider.email,
      password: f.password,
    }),
  )
  return u.rpc('get_requirement_brief_baselines', { p_project_id: project })
}
