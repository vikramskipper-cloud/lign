// Local-only integration: real uploads, immutable page anchors, sharing and feedback.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { ensureAcceptedProposal } from './agree-brief.mjs'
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
assert.equal(new URL(cfg.API_URL).hostname, '127.0.0.1')
assert.equal(new URL(cfg.API_URL).port, '58321')
const opts = { auth: { persistSession: false, autoRefreshToken: false } },
  service = createClient(cfg.API_URL, cfg.SERVICE_ROLE_KEY, opts),
  ok = (r) => {
    assert.equal(r.error, null, r.error?.message)
    return r.data
  },
  stamp = Date.now()
async function login(p) {
  const c = createClient(cfg.API_URL, cfg.ANON_KEY, opts)
  ok(await c.auth.signInWithPassword({ email: p.email, password: f.password }))
  return c
}
const owner = await login(f.people.owner),
  lead = await login(f.people.senior),
  client = await login(v.people.client),
  viewer = await login(v.people.viewer),
  outsider = await login(f.people.outsider)
const org = ok(
  await service
    .from('organizations')
    .insert({
      name: 'Drawing review ' + stamp,
      slug: 'drawing-review-' + stamp,
    })
    .select('id')
    .single(),
).id
for (const [p, role] of [
  [f.people.owner, 'owner'],
  [f.people.senior, 'member'],
])
  ok(
    await service.from('organization_members').insert({
      organization_id: org,
      user_id: p.userId,
      role,
      status: 'active',
      activated_at: new Date().toISOString(),
    }),
  )
const workspace = ok(
    await owner.rpc('create_workspace_team', {
      p_organization_id: org,
      p_name: 'Drawing team',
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
const project = ok(
  await owner.rpc('create_project_with_client', {
    p_workspace_id: workspace,
    p_name: 'Design review test',
    p_code: 'DRW',
    p_lead_member_id: leadMember,
  }),
)[0].out_project_id
const people = {}
for (const [key, person, api, role] of [
  ['client', v.people.client, client, 'approver'],
  ['viewer', v.people.viewer, viewer, 'observer'],
]) {
  const invite = ok(
    await owner.rpc('invite_project_participant', {
      p_workspace_id: workspace,
      p_project_id: project,
      p_email: person.email,
      p_display_name: 'Drawing ' + key,
      p_role: role,
    }),
  )[0]
  ok(
    await api.rpc('claim_stakeholder_invitation', {
      p_token: invite.out_token,
    }),
  )
  people[key] = {
    ...person,
    stakeholder: invite.out_stakeholder_id,
    participant: ok(
      await service
        .from('project_participants')
        .select('id')
        .eq('project_id', project)
        .eq('stakeholder_id', invite.out_stakeholder_id)
        .single(),
    ).id,
  }
}
const addSpace = async (name, parent = null) => ok(await lead.rpc('save_project_area', {
  p_project_id: project, p_name: name, p_parent_id: parent,
}))
const front = await addSpace('Front of house')
const counter = await addSpace('Welcome counter', front)
const store = await addSpace('Sample store')
async function addCheck(title, area, priority = null) {
  return ok(await lead.rpc('create_requirement_with_areas', {
    p_project_id: project, p_workspace_id: workspace, p_title: title,
    p_description: 'Demo requirement.\n\nAcceptance: Confirm the dimension on the drawing.',
    p_status: 'active', p_priority: priority, p_area_ids: area ? [area] : [],
  }))[0].out_requirement_id
}
const circulation = await addCheck('Entrance clear route', front)
const counterCheck = await addCheck('Welcome counter clearance', counter, 'critical')
const storageCheck = await addCheck('Sample store handles', store)
const projectCheck = await addCheck('Retain entrance doors', null)
await ensureAcceptedProposal(
  lead,
  client,
  project,
  people.client.participant,
  owner,
)
const asset = ok(
  await lead
    .from('design_assets')
    .insert({
      workspace_id: workspace,
      project_id: project,
      name: 'Reception design',
      created_by_profile_id: f.people.senior.userId,
    })
    .select('id')
    .single(),
).id
const setSpaces = (api, ids, expected = []) => api.rpc('set_design_spaces', {
  p_asset_id: asset, p_area_ids: ids, p_expected_area_ids: expected,
})
assert.equal((await setSpaces(client, [counter])).error?.code, '42501')
assert.equal((await setSpaces(lead, ['10000000-0000-0000-0000-000000000001'])).error?.code, '23514')
ok(await setSpaces(lead, [counter]))
assert.equal((await setSpaces(lead, [store])).error?.code, 'PT409')
function pdfFile(label, count = 3, sheets = []) {
  const labels = sheets.length
    ? ` /PageLabels << /Nums [${sheets.map((sheet, index) => `${index} << /P (${sheet}) >>`).join(' ')}] >>`
    : ''
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R${labels} >>`,
    `<< /Type /Pages /Kids [${Array.from({ length: count }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${count} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  for (let page = 1; page <= count; page++) {
    const content = `0.95 0.93 0.90 rg 0 0 600 800 re f 0.2 0.2 0.2 RG 40 120 520 480 re S 40 360 m 560 360 l S 0.15 0.15 0.15 rg BT /F1 24 Tf 45 735 Td (${label} - Sheet ${page}) Tj ET BT /F1 14 Tf 45 695 Td (Reception layout - Review drawing) Tj ET`
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] ${page === 3 ? '/Rotate 90' : ''} /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + (page - 1) * 2} 0 R >>`,
    )
    objects.push(
      `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    )
  }
  let text = '%PDF-1.4\n',
    offsets = [0]
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(text))
    text += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(text)
  text +=
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets
      .slice(1)
      .map((o) => String(o).padStart(10, '0') + ' 00000 n \n')
      .join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(text)
}
const svg = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#fff"/><rect x="100" y="100" width="600" height="400" fill="#f3efe8" stroke="#5e5950"/><text x="120" y="160" font-size="28">Reception concept</text><path d="M100 300H700M400 100V500" stroke="#5e5950"/></svg>',
)
async function upload(version, bytes, mime, name, role) {
  const r = ok(
    await lead.rpc('start_version_file_upload', {
      p_asset_version_id: version,
      p_checksum_hex: createHash('sha256').update(bytes).digest('hex'),
      p_mime_type: mime,
      p_size_bytes: bytes.length,
    }),
  )[0]
  if (r.out_action === 'upload_required')
    ok(
      await lead.storage
        .from(r.out_bucket)
        .upload(r.out_object_path, new Blob([bytes], { type: mime })),
    )
  ok(
    await lead.rpc('finalize_version_file_upload', {
      p_file_id: r.out_file_id,
      p_asset_version_id: version,
      p_display_name: name,
      p_role: role,
    }),
  )
  return ok(
    await lead
      .from('version_files')
      .select('id,file_id')
      .eq('asset_version_id', version)
      .eq('file_id', r.out_file_id)
      .single(),
  )
}
const version = ok(
    await lead.rpc('create_draft_version', {
      p_project_id: project,
      p_design_asset_id: asset,
      p_label: 'First design',
    }),
  ),
  pdf = await upload(
    version,
    pdfFile('LIGN v1', 3, ['A-101', 'A-102', 'A-103']),
    'application/pdf',
    'Reception drawings.pdf',
    'primary',
  ),
  image = await upload(
    version,
    svg,
    'image/svg+xml',
    'Reception concept.svg',
    'reference',
  )
async function publish(id) {
  for (const [api, action] of [
    [lead, 'submit'],
    [owner, 'approve'],
  ])
    ok(
      await api.rpc('transition_design_version_review', {
        p_version_id: id,
        p_expected_version: ok(
          await api.rpc('get_design_version_access', { p_version_id: id }),
        ).version,
        p_action: action,
        p_note:
          action === 'approve' ? 'Checked design and drawing package' : '',
      }),
    )
  ok(await lead.rpc('publish_version', { p_asset_version_id: id }))
}
await publish(version)
ok(
  await owner.rpc('share_design_version', {
    p_version_id: version,
    p_participant_ids: [people.client.participant, people.viewer.participant],
  }),
)
const pin = { x: 0.3, y: 0.4, tool: 'point', color: '#C2410C', strokeWidth: 2 },
  shape = {
    x: 0.2,
    y: 0.2,
    w: 0.4,
    h: 0.3,
    tool: 'pen',
    color: '#DC2626',
    strokeWidth: 2,
    points: [
      { x: 0.2, y: 0.2 },
      { x: 0.4, y: 0.5 },
      { x: 0.6, y: 0.3 },
    ],
  }
const mark = async (api, file, page, position, note, audience = 'internal') =>
  api.rpc('create_design_markup', {
    p_version_file_id: file,
    p_page_number: page,
    p_position: position,
    p_note: note,
    p_audience: audience,
  })
const internal = ok(
    await mark(lead, pdf.id, 1, pin, 'Internal cost and joinery note'),
  ),
  shared = ok(
    await mark(
      client,
      pdf.id,
      2,
      pin,
      'Increase the clear entrance width',
      'shared',
    ),
  )
ok(await mark(lead, pdf.id, 3, shape, 'Redline the reception counter'))
const getFixes = (actor, revisionId = version) =>
  actor.rpc('get_design_redline_fixes', { p_version_id: revisionId })
const assign = (actor, person, token = null, dueOn = '2027-01-15') =>
  actor.rpc('save_design_redline_fix', {
    p_annotation_id: shared,
    p_assignee_id: person,
    p_due_on: dueOn,
    p_expected_token: token,
  })
const roster = ok(await getFixes(lead))
assert.equal(roster.canAssign, true)
const leadParticipant = ok(await service.from('project_participants').select('id')
  .eq('project_id', project).eq('workspace_member_id', leadMember).single())
const assignee = roster.people.find((person) => person.id === leadParticipant.id)
assert(assignee)
assert(!roster.people.some((person) => person.id === people.client.participant))
assert.equal((await assign(lead, people.client.participant)).error?.code, '23514')
assert.equal((await assign(client, assignee.id)).error?.code, '42501')
assert.equal((await getFixes(outsider)).error?.code, '42501')
ok(await assign(lead, assignee.id))
const originalFix = ok(await getFixes(lead)).fixes[0]
assert.equal(originalFix.assigneeId, assignee.id)
assert.equal(originalFix.dueOn, '2027-01-15')
assert.equal((await assign(lead, assignee.id)).error?.code, 'PT409')
ok(await assign(lead, assignee.id, originalFix.token, '2027-01-16'))
assert.equal((await assign(lead, null, originalFix.token)).error?.code, 'PT409')
assert.equal(ok(await getFixes(client)), null)
assert.equal(ok(await getFixes(viewer)), null)
assert.equal((await client.from('design_redline_fixes').select('*')).error?.code, '42501')

for (const tool of ['region', 'arrow', 'ellipse', 'highlight'])
  ok(
    await mark(
      lead,
      image.id,
      null,
      { ...shape, tool, points: [shape.points[0], shape.points[2]] },
      'Image ' + tool + ' note',
    ),
  )
assert.equal(
  ok(await client.from('annotations').select('id').eq('id', internal)).length,
  0,
)
assert.equal(
  ok(await viewer.from('annotations').select('id').eq('id', shared)).length,
  1,
)
assert.equal(
  (await mark(client, pdf.id, 1, pin, 'Private forgery', 'internal')).error
    ?.code,
  '42501',
)
assert.equal(
  (await mark(outsider, pdf.id, 1, pin, 'Outsider')).error?.code,
  '42501',
)
assert.equal(
  (await mark(lead, pdf.id, null, pin, 'Missing page')).error?.code,
  '23514',
)
assert.equal(
  (await mark(lead, image.id, 2, pin, 'Wrong anchor')).error?.code,
  '23514',
)
assert.equal(
  (await mark(lead, pdf.id, 1, { ...pin, x: 1.1 }, 'Outside page')).error?.code,
  '22023',
)
assert.equal(
  (await mark(viewer, pdf.id, 1, pin, 'Observer cannot mark', 'shared')).error
    ?.code,
  '42501',
)
const before = ok(
  await service
    .from('annotations')
    .select('id')
    .eq('asset_version_id', version),
).length
assert((await mark(lead, pdf.id, 1, pin, '')).error)
assert.equal(
  ok(
    await service
      .from('annotations')
      .select('id')
      .eq('asset_version_id', version),
  ).length,
  before,
)
assert.equal(
  (
    await service
      .from('annotations')
      .update({ position: { ...pin, x: 0.8 } })
      .eq('id', shared)
  ).error?.code,
  '23514',
)
const checklist = async (api, id = version) =>
  ok(await api.rpc('get_design_requirement_checklist', { p_version_id: id }))
const initialChecklist = await checklist(lead)
assert.deepEqual(initialChecklist.areaIds, [counter])
assert(initialChecklist.rows.some((row) => row.id === circulation))
assert(initialChecklist.rows.some((row) => row.id === projectCheck))
assert(!initialChecklist.rows.some((row) => row.id === storageCheck))
assert.equal((await client.rpc('get_design_requirement_checklist', { p_version_id: version })).error?.code, '42501')
const coverage = async (area = counter) => ok(await lead.rpc('get_space_design_coverage', {
  p_project_id: project, p_area_id: area,
}))
assert.equal((await coverage()).requirements[counterCheck].verified, 0)
assert.equal((await coverage(front)).requirements[counterCheck].designs, 1)
assert.equal((await coverage(store)).requirements[storageCheck], undefined)
const readiness = async () => ok(await lead.rpc('get_release_readiness_for_version', {
  p_asset_version_id: version,
}))
assert.equal((await readiness()).applicable_count, initialChecklist.rows.length)
assert.equal((await readiness()).critical_unassessed_count, 1)
const createApproval = (stakeholder = people.client.stakeholder) => lead.rpc('create_approval_draft', {
  p_project_id: project, p_design_asset_id: asset, p_version_id: version,
  p_policy: 'single', p_approver_sh_ids: [stakeholder], p_approver_wm_ids: [],
  p_title: 'Current requirement evidence',
})
assert.equal((await createApproval(people.viewer.stakeholder)).error?.code, '23514')
const approval = ok(await createApproval())
const sendApproval = () => lead.rpc('send_approval_request', {
  p_approval_request_id: approval,
})
assert.match((await sendApproval()).error?.message, /outstanding critical requirements/)
const entry = initialChecklist.rows.find((row) => row.id === counterCheck)
const checkArgs = {
  p_version_id: version, p_requirement_id: counterCheck, p_expected_context: entry.token,
  p_expected_assessed_at: null, p_status: 'satisfied', p_note: 'Checked the PDF dimensions.',
  p_annotation_id: internal,
}
assert.equal((await lead.rpc('record_design_requirement_check', { ...checkArgs, p_annotation_id: '10000000-0000-0000-0000-000000000001' })).error?.code, '23514')
ok(await lead.rpc('record_design_requirement_check', checkArgs))
assert.equal((await lead.rpc('record_design_requirement_check', checkArgs)).error?.code, 'PT409')
assert.equal((await checklist(lead)).rows.find((row) => row.id === counterCheck).result.annotationId, internal)
assert.equal((await coverage()).requirements[counterCheck].verified, 1)
assert.equal((await readiness()).critical_unassessed_count, 0)
ok(await sendApproval())
const decision = ok(await client.rpc('get_approval', { p_approval_request_id: approval }))
ok(await client.rpc('respond_to_approval', {
  p_approver_slot_id: decision.slots[0].id, p_decision: 'approved',
  p_comment: 'Approval after checking the drawing.',
}))
const finalReadiness = async () => ok(await lead.rpc('get_release_readiness_for_publish', {
  p_design_asset_id: asset, p_version_id: version, p_release_type: 'final',
}))
assert.equal((await finalReadiness()).can_publish, true)
ok(await lead.rpc('edit_requirement', {
  p_requirement_id: counterCheck,
  p_title: 'Updated welcome counter clearance',
  p_priority: null,
}))
const changedCheck = await checklist(lead)
assert.equal(changedCheck.rows.find((row) => row.id === counterCheck).result.needsRecheck, true)
assert.equal(changedCheck.history[0].context.title, 'Welcome counter clearance')
assert.equal((await readiness()).critical_recheck_count, 1)
const staleReadiness = await finalReadiness()
assert.equal(staleReadiness.can_publish, false)
assert(staleReadiness.blocking_conditions.some((condition) => condition.code === 'critical_requirements_unassessed'))
const next = ok(
    await lead.rpc('create_draft_version', {
      p_project_id: project,
      p_design_asset_id: asset,
      p_label: 'Revised design',
    }),
  ),
  nextPdf = await upload(
    next,
    pdfFile('LIGN v2', 4, ['COVER', 'A-103', 'A-102', 'A-101']),
    'application/pdf',
    'Reception drawings v2.pdf',
    'primary',
  ),
  nextImage = await upload(
    next,
    svg,
    'image/svg+xml',
    'Reception concept v2.svg',
    'reference',
  )
assert.equal((await checklist(lead, next)).rows.find((row) => row.id === counterCheck).result, null)
assert.equal((await coverage()).requirements[counterCheck].verified, 0)
console.log('PASS space assignment, inheritance, coverage, markup evidence, independent revision checks, and immutable check history')

const otherAsset = ok(
  await lead
    .from('design_assets')
    .insert({
      workspace_id: workspace,
      project_id: project,
      name: 'Unrelated design',
      created_by_profile_id: f.people.senior.userId,
    })
    .select('id')
    .single(),
).id
const otherVersion = ok(
  await lead.rpc('create_draft_version', {
    p_project_id: project,
    p_design_asset_id: otherAsset,
  }),
)
const root = ok(
  await client
    .from('comments')
    .select('id')
    .eq('target_annotation_id', shared)
    .single(),
).id
const feedback = async (api = lead, id = next) =>
  ok(await api.rpc('get_design_revision_feedback', { p_version_id: id }))
let rows = (await feedback()).rows
assert(rows.some((r) => r.commentId === root && r.state === 'open'))
assert.equal(
  (await client.rpc('get_design_revision_feedback', { p_version_id: next }))
    .error?.code,
  '42501',
)
const update = async (
  api,
  action,
  expected,
  note = 'Reviewed the entrance clearance',
) =>
  api.rpc('transition_design_feedback', {
    p_comment_id: root,
    p_target_version_id: next,
    p_expected_event_id: expected,
    p_action: action,
    p_note: note,
  })
assert.equal(
  (
    await lead.rpc('transition_design_feedback', {
      p_comment_id: root,
      p_target_version_id: otherVersion,
      p_expected_event_id: null,
      p_action: 'addressed',
      p_note: 'Wrong design',
    })
  ).error?.code,
  '23514',
)
assert.equal(
  (
    await lead.rpc('transition_design_feedback', {
      p_comment_id: root,
      p_target_version_id: version,
      p_expected_event_id: null,
      p_action: 'addressed',
      p_note: 'Same version is not a revision',
    })
  ).error?.code,
  '23514',
)
assert.equal(
  (
    await lead
      .from('design_feedback_events')
      .insert({
        project_id: project,
        workspace_id: workspace,
        resolution_id: '00000000-0000-0000-0000-000000000000',
        sequence: 1,
        action: 'verified',
        note: 'Forged direct write',
        actor_id: f.people.senior.userId,
      })
  ).error?.code,
  '42501',
)
ok(
  await update(
    lead,
    'addressed',
    null,
    'Widened the entrance to 1100 mm in v2',
  ),
)
assert.equal(ok(await getFixes(lead, next)).fixes[0].annotationId, shared)
let row = (await feedback()).rows.find((r) => r.commentId === root)
assert.equal(row.state, 'addressed')
assert.equal((await update(lead, 'verified', row.eventId)).error?.code, '42501')
assert.equal((await update(owner, 'verified', null)).error?.code, 'PT409')
await publish(next)
ok(
  await owner.rpc('share_design_version', {
    p_version_id: next,
    p_participant_ids: [people.client.participant],
  }),
)
rows = (await feedback(client)).rows
assert(!rows.some((r) => r.body.includes('Internal cost')))
row = rows.find((r) => r.commentId === root)
assert(row.canVerify)
ok(await update(client, 'verified', row.eventId))
assert.equal(
  (await feedback(client)).rows.find((r) => r.commentId === root).state,
  'verified',
)
row = (await feedback(client)).rows.find((r) => r.commentId === root)
ok(
  await update(
    client,
    'reopened',
    row.eventId,
    'Door swing still needs changing',
  ),
)
row = (await feedback()).rows.find((r) => r.commentId === root)
ok(
  await update(
    lead,
    'addressed',
    row.eventId,
    'Corrected the door swing in the review record',
  ),
)
assert.equal(
  ok(
    await service.from('annotations').select('id').eq('asset_version_id', next),
  ).length,
  0,
)
assert.equal(
  ok(
    await viewer
      .from('design_feedback_resolutions')
      .select('id')
      .eq('target_version_id', next),
  ).length,
  0,
)
assert.equal(
  (
    await service
      .from('design_feedback_events')
      .update({ note: 'Forged history' })
      .eq('id', row.eventId)
  ).error?.code,
  '23514',
)
const future = ok(
  await lead.rpc('create_draft_version', {
    p_project_id: project,
    p_design_asset_id: asset,
    p_label: 'Private next draft',
  }),
)
await upload(
  future,
  pdfFile('LIGN v3'),
  'application/pdf',
  'Private working draft.pdf',
  'primary',
)
const futureLarge = await upload(
  future,
  pdfFile('Large drawing set', 120),
  'application/pdf',
  '120-sheet drawing set.pdf',
  'reference',
)
const invalidPdf = await upload(
  future,
  Buffer.from('Invalid PDF fixture'),
  'application/pdf',
  'Unreadable drawing.pdf',
  'reference',
)
const path = new URL(
  '../../ops/.tmp/design-review-fixture.json',
  import.meta.url,
)
writeFileSync(
  path,
  JSON.stringify({
    workspace,
    project,
    asset,
    version,
    next,
    future,
    pdf,
    image,
    nextPdf,
    nextImage,
    futureLarge,
    invalidPdf,
    root,
    shared,
    password: f.password,
    owner: f.people.owner,
    lead: f.people.senior,
    people,
  }),
)
chmodSync(path, 0o600)
console.log(
  'PASS design markup: real PDF/image uploads, validated immutable page geometry, atomic notes, audiences, unanimous prior gates, version-scoped fixes, independent verification/reopen, stale writes and hidden private versions',
)
