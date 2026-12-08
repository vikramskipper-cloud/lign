import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { ensureAgreedBrief } from './agree-brief.mjs'

const require = createRequire(
  new URL('../../app/package.json', import.meta.url),
)
const { createClient } = require('@supabase/supabase-js')
const conf = JSON.parse(
  readFileSync(new URL('../../ops/.tmp/access-local.json', import.meta.url)),
)
const fixture = JSON.parse(
  readFileSync(
    new URL('../../ops/.tmp/planning-fixture.json', import.meta.url),
  ),
)
assert.equal(new URL(conf.API_URL).host, '127.0.0.1:58321')
const config = { auth: { persistSession: false, autoRefreshToken: false } }
const service = createClient(conf.API_URL, conf.SERVICE_ROLE_KEY, config)
const ok = (response) => {
  assert.equal(response.error, null, response.error?.message)
  return response.data
}
const reject = (response, code) =>
  assert.equal(response.error?.code, code, response.error?.message)
async function login(email) {
  const api = createClient(conf.API_URL, conf.ANON_KEY, config)
  ok(await api.auth.signInWithPassword({ email, password: fixture.password }))
  return api
}
const owner = await login(fixture.people.owner.email)
const lead = await login(fixture.people.senior.email)
const designer = await login(fixture.people.junior.email)
const workspace = fixture.wsA
const stamp = Date.now()
const memberId = async (person) =>
  ok(
    await service
      .from('workspace_members')
      .select('id')
      .eq('workspace_id', workspace)
      .eq('user_id', person.userId)
      .single(),
  ).id
const project = ok(
  await owner.rpc('create_project_full', {
    p_workspace_id: workspace,
    p_name: 'Deliverable register ' + stamp,
    p_lead_member_id: await memberId(fixture.people.senior),
    p_client_emails: [],
  }),
)[0].out_project_id
const milestones = async (actor = lead, projectId = project) =>
  ok(await actor.rpc('get_project_scope_milestones', { p_project_id: projectId }))
assert.equal((await milestones()).mode, 'unplanned')
const legacy = ok(
  await owner.rpc('create_project_full', {
    p_workspace_id: workspace,
    p_name: 'Legacy milestone ' + stamp,
    p_lead_member_id: await memberId(fixture.people.senior),
    p_client_emails: [],
  }),
)[0].out_project_id
ok(await service.from('projects').update({ created_at: '2026-11-30T00:00:00Z' }).eq('id', legacy))
assert.equal((await milestones(lead, legacy)).mode, 'legacy')

const designerParticipant = ok(
  await owner.rpc('add_project_participant', {
    p_project_id: project,
    p_workspace_member_id: await memberId(fixture.people.junior),
    p_stakeholder_id: null,
    p_role: 'contributor',
  }),
)
assert(designerParticipant)
async function invite(role, inviter = lead) {
  const email = `deliverable-${role}-${stamp}@example.test`
  const user = ok(
    await service.auth.admin.createUser({
      email,
      password: fixture.password,
      email_confirm: true,
    }),
  ).user
  const api = await login(email)
  const invite = ok(
    await inviter.rpc('invite_project_participant', {
      p_workspace_id: workspace,
      p_project_id: project,
      p_email: email,
      p_role: role,
      p_display_name: 'Delivery ' + role,
    }),
  )[0]
  ok(
    await api.rpc('claim_stakeholder_invitation', {
      p_token: invite.out_token,
    }),
  )
  const pp = ok(
    await service
      .from('project_participants')
      .select('id')
      .eq('project_id', project)
      .eq('stakeholder_id', invite.out_stakeholder_id)
      .single(),
  )
  return {
    api,
    email,
    userId: user.id,
    participant: pp.id,
    stakeholder: invite.out_stakeholder_id,
  }
}
const client = await invite('approver')
const consultant = await invite('reviewer')
const contractor = await invite('observer', owner)
const area = ok(
  await lead.rpc('save_project_area', {
    p_project_id: project,
    p_name: 'Reception',
  }),
)
await ensureAgreedBrief(lead, client.api, project, client.participant)
const brief = ok(await lead.rpc('get_project_brief', { p_project_id: project }))
const revision = brief.revisions.find(
  (item) => item.decision?.decision === 'agreed',
).id
const referenceBoard = ok(
  await lead.rpc('save_reference_board', {
    p_project_id: project,
    p_title: 'Reception design direction',
    p_kind: 'references',
  }),
)
ok(
  await lead.rpc('share_reference_board', {
    p_board_id: referenceBoard,
    p_expected_version: 1,
  }),
)
const reference = ok(
  await lead.rpc('save_reference_card', {
    p_board_id: referenceBoard,
    p_title: 'Reception palette',
  }),
)

const planned = (title, signoff) => ({
  id: randomUUID(),
  title,
  description: 'Agreed package contents',
  areaIds: [area],
  requirementIds: [],
  signoff,
})
const layout = planned('Reception layout', 'client')
const elevation = planned('Welcome counter elevations', 'client')
const missing = planned('Lounge finishes', 'client')
const internal = planned('Production notes', 'internal')
const engineering = planned('Structural check', 'consultant')
const initial = {
  title: 'Reception proposal',
  summary: 'Design the welcome area',
  scope: 'Drawings and technical checks',
  budget: 'Approved allowance',
  timing: 'Agreed schedule',
  assumptions: '',
  sections: [
    {
      id: 'reception',
      title: 'Reception design',
      concept: 'A clear arrival route',
      materials: 'Oak',
      areaId: area,
    },
  ],
  referenceIds: [reference],
  requirementIds: [],
  deliverables: [layout, elevation, missing, internal, engineering],
}
const plan = async (actor = lead) =>
  ok(await actor.rpc('get_project_design_plan', { p_project_id: project }))
const state = async () =>
  ok(await lead.rpc('get_project_proposal', { p_project_id: project }))
const saveProposal = (actor, document, version) =>
  actor.rpc('save_project_proposal', {
    p_project_id: project,
    p_document: document,
    p_brief_revision_id: revision,
    p_respondent_id: client.participant,
    p_expected_version: version,
  })
const proposalStep = (actor, action, version) =>
  actor.rpc('transition_project_proposal', {
    p_project_id: project,
    p_expected_version: version,
    p_action: action,
  })
const accept = async () => {
  const latest = await state()
  ok(
    await client.api.rpc('respond_project_proposal', {
      p_project_id: project,
      p_revision_id: latest.currentRevisionId,
      p_decision: 'accepted',
      p_note: 'Agree the scope and deliverable list.',
    }),
  )
}

reject(
  await saveProposal(
    designer,
    { ...initial, deliverables: [{ ...layout, areaIds: [randomUUID()] }] },
    0,
  ),
  '23514',
)
let version = ok(await saveProposal(designer, initial, 0))
assert.equal((await plan(client.api)).rows.length, 0)
version = ok(await proposalStep(designer, 'submit', version))
reject(await proposalStep(designer, 'request_acceptance', version), '23514')
ok(await proposalStep(lead, 'request_acceptance', version))
const reviewed = await state()
const expected = ok(
  await client.api.rpc('get_proposal_revision', {
    p_revision_id: reviewed.currentRevisionId,
  }),
)
assert.equal(expected.document.deliverables.length, 5)
assert.equal((await plan(client.api)).agreed, false)
await accept()
assert.equal((await plan()).rows.length, 5)
assert.equal((await plan(client.api)).rows.length, 3)
assert.equal(await plan(consultant.api), null)
assert((await plan()).rows.every((row) => row.status === 'not_added'))

async function design(name) {
  return ok(
    await designer
      .from('design_assets')
      .insert({
        workspace_id: workspace,
        project_id: project,
        name,
        created_by_profile_id: fixture.people.junior.userId,
      })
      .select('id')
      .single(),
  ).id
}
async function draft(asset) {
  return ok(
    await designer.rpc('create_draft_version', {
      p_project_id: project,
      p_design_asset_id: asset,
    }),
  )
}
async function attachDrawingFile(versionId, role, name, content) {
  const bytes = Buffer.from(content)
  const allocation = ok(
    await designer.rpc('start_version_file_upload', {
      p_asset_version_id: versionId,
      p_checksum_hex: createHash('sha256').update(bytes).digest('hex'),
      p_mime_type: 'text/plain',
      p_size_bytes: bytes.length,
    }),
  )[0]
  if (allocation.out_action === 'upload_required') {
    ok(
      await designer.storage
        .from(allocation.out_bucket)
        .upload(allocation.out_object_path, bytes, {
          contentType: 'text/plain',
        }),
    )
  }
  ok(
    await designer.rpc('finalize_version_file_upload', {
      p_file_id: allocation.out_file_id,
      p_asset_version_id: versionId,
      p_display_name: name,
      p_role: role,
    }),
  )
  return allocation.out_object_path
}
async function prepare(versionId) {
  await attachDrawingFile(versionId, 'primary', 'Design document.txt', 'Package drawing ' + versionId)
  for (const [actor, action] of [
    [designer, 'submit'],
    [lead, 'approve'],
  ]) {
    const stage = ok(
      await actor.rpc('get_design_version_access', { p_version_id: versionId }),
    )
    ok(
      await actor.rpc('transition_design_version_review', {
        p_version_id: versionId,
        p_expected_version: stage.version,
        p_action: action,
      }),
    )
  }
  ok(await designer.rpc('publish_version', { p_asset_version_id: versionId }))
}
const assetA = await design('Layout and counter drawing')
const assetB = await design('Counter detail drawing')
const assetC = await design('Production notes drawing')
const assetD = await design('Structural drawing')
const editWork = (actor, item, assets, progress = 'in_progress', reason = '') =>
  actor.rpc('update_planned_design_work', {
    p_project_id: project,
    p_deliverable_id: item.id,
    p_expected_version: item.version,
    p_owner_id: item.ownerId,
    p_due_on: '2027-01-22',
    p_progress: progress,
    p_blocked_reason: reason,
    p_asset_ids: assets,
  })
const row = async (id, actor = lead) =>
  (await plan(actor)).rows.find((entry) => entry.id === id)
const initialLayout = await row(layout.id)
reject(await editWork(client.api, initialLayout, [assetA]), '42501')
reject(await editWork(designer, initialLayout, [randomUUID()]), '23514')
ok(await editWork(designer, initialLayout, [assetA]))
reject(await editWork(designer, initialLayout, [assetA]), 'PT409')
ok(await editWork(designer, await row(elevation.id), [assetA, assetB]))
ok(await editWork(designer, await row(internal.id), [assetC]))
ok(await editWork(designer, await row(engineering.id), [assetD]))
ok(
  await editWork(
    designer,
    await row(missing.id),
    [],
    'blocked',
    'Waiting for a client sample.',
  ),
)
assert.equal((await row(missing.id)).status, 'blocked')
assert.equal((await row(missing.id, client.api)).status, 'not_added')
assert.equal((await row(missing.id, client.api)).blockedReason, null)
const a1 = await draft(assetA)
const b1 = await draft(assetB)
const c1 = await draft(assetC)
const d1 = await draft(assetD)
assert.deepEqual((await row(layout.id, client.api)).designs, [])
for (const id of [a1, b1, c1, d1]) await prepare(id)
assert.equal((await row(internal.id)).status, 'signed_off')
assert.equal((await row(engineering.id)).status, 'consultant_review')
const review = ok(
  await lead.rpc('create_review', {
    p_project_id: project,
    p_design_asset_id: assetD,
    p_version_id: d1,
    p_title: 'Structural sign-off',
    p_policy: 'parallel',
    p_reviewer_wm_ids: [],
    p_reviewer_sh_ids: [consultant.stakeholder],
    p_open: false,
  }),
)
ok(await lead.rpc('open_review', { p_review_id: review }))
ok(
  await consultant.api.rpc('respond_to_review', {
    p_review_id: review,
    p_response: 'signed_off',
  }),
)
ok(
  await lead.rpc('complete_review', {
    p_review_id: review,
    p_terminal: 'completed',
    p_cancellation_reason: null,
    p_forced: false,
  }),
)
assert.equal((await row(engineering.id)).status, 'signed_off')
console.log(
  'PASS accepted plan, unstarted work, owners and blockers, and internal/consultant sign-off',
)

const packageExpected = async () =>
  Object.fromEntries(
    (await plan()).rows
      .filter((item) => [layout.id, elevation.id].includes(item.id))
      .map((item) => [
        item.id,
        {
          editVersion: item.version,
          versions: Object.fromEntries(
            item.designs.map((drawing) => [drawing.assetId, drawing.versionId]),
          ),
        },
      ]),
  )
const send = async (actor = lead, expected = undefined) =>
  actor.rpc('send_design_signoff_package', {
    p_project_id: project,
    p_title: 'Reception drawings for sign-off',
    p_deliverable_ids: [layout.id, elevation.id],
    p_approver_id: client.participant,
    p_expected: expected ?? (await packageExpected()),
  })
const decide = (actor, id, decision) =>
  actor.rpc('decide_design_signoff_package', {
    p_package_id: id,
    p_decision: decision,
    p_note: 'Reviewed the package scope and drawings.',
  })
reject(await send(designer), '42501')
reject(await send(lead, {}), 'PT409')
reject(await lead.rpc('create_approval_draft', {
  p_project_id: project, p_design_asset_id: assetA, p_version_id: a1,
  p_policy: 'single', p_approver_wm_ids: [await memberId(fixture.people.junior)],
  p_approver_sh_ids: [], p_title: 'Contributor cannot sign off',
}), '23514')
const organisation = ok(await service.from('workspaces').select('organization_id').eq('id', workspace).single()).organization_id
const previous = ok(await owner.rpc('get_organization_preferences', { p_org: organisation }))
const policy = (value, version) => owner.rpc('save_organization_preferences', {
  p_org: organisation, p_section: 'approvals', p_value: value, p_expected: version,
})
let stalePackage
let waivedRevision
try {
  ok(await policy({ internalReview: false, partialBrief: true, clientSenders: 'contributors', reminderDays: 3 }, previous.version))
  assert.equal((await plan(designer)).canSend, true)
  const extra = await design('Review waiver verification')
  waivedRevision = await draft(extra)
  await attachDrawingFile(waivedRevision, 'primary', 'Review waiver.txt', 'Review waiver ' + waivedRevision)
  assert.equal(ok(await designer.rpc('get_design_version_access', { p_version_id: waivedRevision })).canPublish, true)
  ok(await designer.rpc('publish_version', { p_asset_version_id: waivedRevision }))
  stalePackage = ok(await send(designer))
} finally {
  ok(await policy({ internalReview: true, partialBrief: true, clientSenders: 'leads', reminderDays: 0, ...previous.approvals }, previous.version + 1))
}
assert.equal(ok(await service.from('asset_versions').select('studio_review_waived').eq('id', waivedRevision).single()).studio_review_waived, true)
assert.equal((await plan(designer)).canSend, false)
const packageRequests = ok(
  await service
    .from('design_signoff_package_requests')
    .select('approval_id')
    .eq('package_id', stalePackage),
)
assert.equal(packageRequests.length, 2)
const roster = ok(
  await service
    .from('approval_request_approvers')
    .select('id')
    .eq('approval_request_id', packageRequests[0].approval_id)
    .single(),
)
reject(
  await service
    .from('approval_request_approvers')
    .update({ required: false })
    .eq('id', roster.id),
  '23514',
)
assert.equal((await row(layout.id, client.api)).status, 'waiting')
const actions = async () =>
  ok(await client.api.rpc('get_project_overview', { p_project_id: project }))
    .actions
assert.equal(
  (await actions()).filter((item) => item.kind === 'approval').length,
  1,
)
assert(
  (await actions()).some(
    (item) => item.id === `design-package-${stalePackage}`,
  ),
)
const detail = ok(
  await client.api.rpc('get_approval', {
    p_approval_request_id: packageRequests[0].approval_id,
  }),
)
reject(
  await client.api.rpc('respond_to_approval', {
    p_approver_slot_id: detail.slots[0].id,
    p_decision: 'approved',
    p_comment: 'Single request',
  }),
  '23514',
)
const delivery = async (actor = lead) =>
  ok(await actor.rpc('get_project_delivery', { p_project_id: project }))
const createFinal = (versions, actor = lead) =>
  actor.rpc('create_final_delivery_draft', {
    p_project_id: project,
    p_name: 'Final drawing package',
    p_version_ids: versions,
  })

const a2 = await draft(assetA)
const latestDrawing = (await delivery()).drawings.find(
  (drawing) => drawing.assetId === assetA,
)
assert.equal(latestDrawing.versionId, a2)
assert.deepEqual(latestDrawing.blockers, ['revision_unpublished'])
reject(await createFinal([a1]), '23514')
assert.equal((await plan(client.api)).packages[0].state, 'outdated')
assert(
  !(await actions()).some(
    (item) => item.id === `design-package-${stalePackage}`,
  ),
)
assert(
  !(await plan(client.api)).packages[0].rows
    .flatMap((item) => item.drawings)
    .some((drawing) => drawing.versionId === a2),
)
reject(await decide(client.api, stalePackage, 'approved'), 'PT409')
ok(await decide(lead, stalePackage, 'cancelled'))
const referencePath = await attachDrawingFile(a2, 'reference', 'Private reference.txt', 'Internal reference ' + a2)
await prepare(a2)
const signedPackage = ok(await send())
ok(await decide(client.api, signedPackage, 'approved'))
assert.equal((await row(layout.id)).status, 'signed_off')
assert.equal((await row(elevation.id, client.api)).status, 'signed_off')
assert.equal((await row(missing.id, client.api)).status, 'not_added')
reject(await decide(client.api, signedPackage, 'approved'), 'PT409')
console.log(
  'PASS grouped decisions, shared exact revisions, stale package blocking, and private new drafts',
)

const replacement = planned('Seating and finishes schedule', 'client')
version = ok(
  await proposalStep(designer, 'revise', (await state()).working.edit_version),
)
version = ok(
  await saveProposal(
    designer,
    {
      ...initial,
      deliverables: [layout, elevation, internal, engineering, replacement],
    },
    version,
  ),
)
assert.equal((await row(missing.id)).status, 'blocked')
assert.equal(await row(replacement.id), undefined)
version = ok(await proposalStep(designer, 'submit', version))
ok(await proposalStep(lead, 'request_acceptance', version))
assert.equal(await row(replacement.id), undefined)
await accept()
assert.equal((await row(missing.id)).status, 'removed')
assert.equal((await row(replacement.id)).status, 'not_added')
assert.equal((await row(layout.id)).status, 'signed_off')
console.log(
  'PASS designer proposals preserve accepted scope until client agreement and retain removed history',
)

const beforeDelivery = await delivery()
assert.deepEqual(
  beforeDelivery.drawings
    .filter((drawing) => drawing.ready)
    .map((drawing) => drawing.versionId)
    .sort(),
  [a2, b1].sort(),
)
assert.equal(await delivery(client.api), null)
reject(await createFinal([a2], client.api), '42501')
reject(await createFinal([a2, a1]), '23514')
assert.deepEqual((await delivery()).drafts, [])
const beforeMilestones = await milestones()
assert.equal(beforeMilestones.mode, 'agreed')
assert.equal(beforeMilestones.issued, 0)
assert.equal(beforeMilestones.statuses.filter(({ status }) => status !== 'removed').length, 5)
assert.equal(beforeMilestones.statuses.filter(({ status }) => status === 'signed_off').length, 4)
const sharedDelivery = async (actor) =>
  ok(await actor.rpc('get_shared_final_delivery', { p_project_id: project }))
const setRecipients = (actor, id, selected, expected = []) =>
  actor.rpc('set_final_delivery_recipients', {
    p_release_id: id,
    p_participant_ids: selected,
    p_expected_ids: expected,
  })
const finalDraft = ok(await createFinal([a2]))
reject(await setRecipients(lead, finalDraft, [contractor.participant]), '42501')
const guestEmail = `delivery-guest-${stamp}@example.test`
const inviteGuest = (actor, id) => actor.rpc('invite_final_delivery_recipient', {
  p_release_id: id, p_email: guestEmail,
})
reject(await inviteGuest(lead, finalDraft), '42501')
assert.equal((await milestones()).issued, 0)
assert.equal(ok(await createFinal([a2])), finalDraft)
assert.deepEqual(
  (await delivery()).drafts[0].drawings.map((drawing) => drawing.versionId),
  [a2],
)
ok(
  await lead.rpc('publish_release', {
    p_release_id: finalDraft,
    p_release_type: 'final',
  }),
)
assert.equal((await milestones()).issued, 1)
assert.deepEqual(await sharedDelivery(contractor.api), [])
assert.deepEqual(await sharedDelivery(client.api), [])
reject(await setRecipients(contractor.api, finalDraft, [contractor.participant]), '42501')
reject(await setRecipients(lead, finalDraft, [randomUUID()]), '23514')
ok(await setRecipients(lead, finalDraft, [contractor.participant, client.participant]))
reject(await setRecipients(lead, finalDraft, []), 'PT409')
const rosterAfterShare = ok(await lead.rpc('get_final_delivery_recipients', { p_release_id: finalDraft }))
assert.deepEqual(rosterAfterShare.selected, [contractor.participant, client.participant].sort())
assert(rosterAfterShare.people.some((person) => person.id === contractor.participant))
const sharedFinal = await sharedDelivery(contractor.api)
assert.equal(sharedFinal.length, 1)
assert.equal(sharedFinal[0].id, finalDraft)
assert.equal((await sharedDelivery(client.api))[0].id, finalDraft)
assert.deepEqual(await sharedDelivery(consultant.api), [])
assert.deepEqual(sharedFinal[0].drawings.map((drawing) => drawing.versionId), [a2])
assert.equal(sharedFinal[0].drawings[0].files.length, 1)
const finalFile = sharedFinal[0].drawings[0].files[0]
const signFile = (actor, path) => actor.storage.from('lign-files').createSignedUrl(path, 60)
const signedFile = ok(await signFile(contractor.api, finalFile.storageRef))
assert.equal(await (await fetch(signedFile.signedUrl)).text(), 'Package drawing ' + a2)
reject(await inviteGuest(client.api, finalDraft), '42501')
const guestInvitation = ok(await inviteGuest(lead, finalDraft))
assert(guestInvitation.token && guestInvitation.pending)
assert.deepEqual(ok(await inviteGuest(lead, finalDraft)), { token: null, pending: true })
const guestUser = ok(await service.auth.admin.createUser({
  email: guestEmail, password: fixture.password, email_confirm: true,
})).user
const guest = await login(guestEmail)
assert.deepEqual(await sharedDelivery(guest), [])
const guestIdentity = ok(await guest.rpc('claim_stakeholder_invitation', { p_token: guestInvitation.token }))
assert.equal(ok(await service.from('project_participants').select('id').eq('stakeholder_id', guestIdentity)).length, 0)
const guestWorkspaces = async () => ok(await guest.from('workspaces').select('id').eq('id', workspace))
assert.deepEqual(await guestWorkspaces(), [{ id: workspace }])
assert.equal(ok(await service.from('organization_members').select('id').eq('user_id', guestUser.id)).length, 0)
const guestProjects = ok(await guest.rpc('list_my_shared_projects'))
assert.deepEqual(guestProjects.map((p) => [p.project_id, p.project_role, p.issued_packages]), [[project, 'delivery', 1]])
assert.equal(ok(await guest.from('projects').select('id').eq('id', project)).length, 0)
assert.equal(ok(await guest.from('asset_versions').select('id').in('id', [a1, a2, b1])).length, 0)
reject(await guest.rpc('get_project_overview', { p_project_id: project }), '42501')
assert.equal((await sharedDelivery(guest))[0].id, finalDraft)
assert.equal(await (await fetch(ok(await signFile(guest, finalFile.storageRef)).signedUrl)).text(), 'Package drawing ' + a2)
assert.equal(ok(await contractor.api.from('asset_versions').select('id').in('id', [a1, a2, b1])).length, 0)
assert.equal(ok(await contractor.api.from('releases').select('id').eq('id', finalDraft)).length, 0)
const privateFile = ok(await service.from('version_files')
  .select('file:files!version_files_file_fk(storage_ref)')
  .eq('asset_version_id', b1).single()).file
assert((await signFile(contractor.api, privateFile.storage_ref)).error)
assert((await signFile(contractor.api, referencePath)).error)
assert((await signFile(guest, privateFile.storage_ref)).error)
assert((await signFile(guest, referencePath)).error)
const revokeGuest = (actor) => actor.rpc('revoke_final_delivery_recipient', {
  p_release_id: finalDraft, p_stakeholder_id: guestIdentity,
})
reject(await revokeGuest(guest), '42501')
ok(await revokeGuest(lead))
assert.deepEqual(await guestWorkspaces(), [])
assert.deepEqual(await sharedDelivery(guest), [])
assert.deepEqual(ok(await guest.rpc('list_my_shared_projects')), [])
assert((await signFile(guest, finalFile.storageRef)).error)
assert.deepEqual(ok(await inviteGuest(lead, finalDraft)), { token: null, pending: false })
assert.deepEqual(await guestWorkspaces(), [{ id: workspace }])
assert.equal((await sharedDelivery(guest))[0].id, finalDraft)
ok(await setRecipients(lead, finalDraft, [client.participant], rosterAfterShare.selected))
assert.deepEqual(await sharedDelivery(contractor.api), [])
assert((await signFile(contractor.api, finalFile.storageRef)).error)
console.log('PASS final file access for explicit recipients, scoped downloads, and revocation')
const clientMilestones = await milestones(client.api)
assert.equal(clientMilestones.issued, null)
assert.equal(clientMilestones.deliveryVisible, false)
assert.equal(clientMilestones.statuses.filter(({ status }) => status !== 'removed').length, 3)
const secondDraft = ok(await createFinal([b1]))
ok(await lead.rpc('publish_release', { p_release_id: secondDraft, p_release_type: 'final' }))
assert.equal((await milestones()).issued, 2)
assert.deepEqual(ok(await inviteGuest(lead, secondDraft)), { token: null, pending: false })
assert.equal((await sharedDelivery(guest)).length, 2)
ok(await owner.rpc('revoke_stakeholder', { p_stakeholder_id: guestIdentity }))
assert.deepEqual(await sharedDelivery(guest), [])
const restoredGuest = ok(await inviteGuest(owner, finalDraft))
assert(restoredGuest.token && restoredGuest.pending)
ok(await guest.rpc('claim_stakeholder_invitation', { p_token: restoredGuest.token }))
assert.deepEqual((await sharedDelivery(guest)).map((item) => item.id), [finalDraft])
ok(await setRecipients(lead, secondDraft, [contractor.participant]))
assert.deepEqual((await sharedDelivery(contractor.api)).map((item) => item.id), [secondDraft])
ok(await lead.rpc('withdraw_release', {
  p_release_id: secondDraft,
  p_reason: 'Replaced by an upcoming revision',
}))
assert.equal((await milestones()).issued, 1)
assert.deepEqual(await sharedDelivery(contractor.api), [])
assert((await signFile(contractor.api, privateFile.storage_ref)).error)
console.log('PASS forward-only scope, exact multi-package issue coverage, withdrawn packages, and client privacy')

const afterDelivery = await delivery()
assert.deepEqual(afterDelivery.drafts, [])
assert.equal(afterDelivery.issued[0].id, finalDraft)
assert(afterDelivery.issued[0].issuedAt)
assert(afterDelivery.issued[0].publisher)
assert.deepEqual(
  afterDelivery.issued[0].drawings.map((drawing) => drawing.versionId),
  [a2],
)
assert.deepEqual(
  afterDelivery.drawings
    .filter((drawing) => drawing.ready)
    .map((drawing) => drawing.versionId),
  [b1],
)
reject(await createFinal([a2]), '23514')
assert.equal(await delivery(client.api), null)
console.log(
  'PASS ready and issued delivery revisions, atomic package drafting, and private release records',
)

const path = new URL('../../ops/.tmp/design-plan-fixture.json', import.meta.url)
writeFileSync(
  path,
  JSON.stringify({
    project,
    workspace,
    password: fixture.password,
    lead: fixture.people.senior.email,
    client: client.email,
    contractor: contractor.email,
    consultant: consultant.email,
    deliveryGuest: guestEmail,
    packageId: signedPackage,
  }),
)
chmodSync(path, 0o600)
