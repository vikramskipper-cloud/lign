// Local-only header/Overview redesign. Gates, sign-offs and sharing use real existing APIs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { signInLocal } from './helpers/local-browser-auth.mjs'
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
      name: 'Project page studio ' + stamp,
      slug: 'project-page-' + stamp,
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
const fresh = await create('Northgate Flagship', 'NGF'),
  ready = await create('Approved scope project', 'ASP')
ok(await ownerApi.from('projects').update({ status: 'active' }).eq('id', fresh))
const clientInvite = ok(
  await ownerApi.rpc('invite_project_participant', {
    p_workspace_id: workspace,
    p_project_id: ready,
    p_email: v.people.client.email,
    p_role: 'approver',
    p_display_name: 'Taylor Client',
  }),
)[0]
ok(
  await clientApi.rpc('claim_stakeholder_invitation', {
    p_token: clientInvite.out_token,
  }),
)
const viewerInvite = ok(
  await ownerApi.rpc('invite_project_participant', {
    p_workspace_id: workspace,
    p_project_id: ready,
    p_email: v.people.viewer.email,
    p_role: 'observer',
    p_display_name: 'Project observer',
  }),
)[0]
ok(
  await viewerApi.rpc('claim_stakeholder_invitation', {
    p_token: viewerInvite.out_token,
  }),
)
const participant = ok(
  await service
    .from('project_participants')
    .select('id')
    .eq('project_id', ready)
    .eq('stakeholder_id', clientInvite.out_stakeholder_id)
    .single(),
).id
await ensureAcceptedProposal(leadApi, clientApi, ready, participant, ownerApi)
const asset = ok(
    await leadApi
      .from('design_assets')
      .insert({
        workspace_id: workspace,
        project_id: ready,
        name: 'Lobby elevations',
        created_by_profile_id: f.people.senior.userId,
      })
      .select('id')
      .single(),
  ).id,
  version = ok(
    await leadApi.rpc('create_draft_version', {
      p_project_id: ready,
      p_design_asset_id: asset,
    }),
  ),
  body = 'Project Overview sample ' + stamp
const upload = ok(
  await leadApi.rpc('start_version_file_upload', {
    p_asset_version_id: version,
    p_checksum_hex: createHash('sha256').update(body).digest('hex'),
    p_mime_type: 'text/plain',
    p_size_bytes: Buffer.byteLength(body),
  }),
)[0]
if (upload.out_action === 'upload_required')
  ok(
    await leadApi.storage
      .from(upload.out_bucket)
      .upload(upload.out_object_path, new Blob([body], { type: 'text/plain' })),
  )
ok(
  await leadApi.rpc('finalize_version_file_upload', {
    p_file_id: upload.out_file_id,
    p_asset_version_id: version,
    p_display_name: 'Elevation.txt',
    p_role: 'primary',
  }),
)
const access = async () =>
  ok(await leadApi.rpc('get_design_version_access', { p_version_id: version }))
ok(
  await leadApi.rpc('transition_design_version_review', {
    p_version_id: version,
    p_expected_version: (await access()).version,
    p_action: 'submit',
  }),
)
ok(
  await ownerApi.rpc('transition_design_version_review', {
    p_version_id: version,
    p_expected_version: (await access()).version,
    p_action: 'approve',
  }),
)
ok(await leadApi.rpc('publish_version', { p_asset_version_id: version }))
ok(
  await leadApi.rpc('set_current_version', {
    p_design_asset_id: asset,
    p_version_id: version,
  }),
)
const approval = ok(
  await leadApi.rpc('create_approval_draft', {
    p_project_id: ready,
    p_design_asset_id: asset,
    p_version_id: version,
    p_policy: 'single',
    p_approver_sh_ids: [clientInvite.out_stakeholder_id],
    p_approver_wm_ids: [],
    p_title: 'Client elevation decision',
  }),
)
ok(
  await leadApi.rpc('send_approval_request', {
    p_approval_request_id: approval,
  }),
)
const future = ok(
  await leadApi.rpc('create_draft_version', {
    p_project_id: ready,
    p_design_asset_id: asset,
    p_label: 'PRIVATE FUTURE REVISION',
  }),
)
const { chromium } = await import(
    process.env.PLAYWRIGHT_MODULE ?? 'playwright'
  ),
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH,
  }),
  contexts = [],
  errors = [],
  base = 'http://127.0.0.1:5179',
  project = (id) => `${base}/workspace/${workspace}/project/${id}`
async function login(person, touch = false) {
  const c = await browser.newContext({
    viewport: touch
      ? { width: 768, height: 1024 }
      : { width: 1440, height: 1000 },
    hasTouch: touch,
  })
  contexts.push(c)
  await c.route('**/*', (r) =>
    new URL(r.request().url()).hostname.endsWith('supabase.co')
      ? r.abort('blockedbyclient')
      : r.continue(),
  )
  const p = await c.newPage()
  p.setDefaultTimeout(35000)
  p.on('pageerror', (e) => errors.push(e.message))
  await signInLocal(p, base, person.email, f.password)
  return p
}
const header = (p) => p.locator('.project-header'),
  modal = (p, name) => p.getByRole('dialog', { name, exact: true })
try {
  const owner = await login(f.people.owner)
  await owner.goto(project(fresh) + '/overview')
  await header(owner)
    .getByRole('heading', { name: 'Northgate Flagship', exact: true })
    .waitFor()
  assert.equal(await owner.getByRole('heading', { level: 1 }).count(), 1)
  await owner
    .getByRole('region', { name: 'Next step', exact: true })
    .getByRole('heading', { name: 'Write the brief', exact: true })
    .waitFor()
  assert.equal(
    await owner
      .getByRole('heading', { name: 'Write the brief', exact: true })
      .count(),
    1,
  )
  assert.equal(
    await header(owner)
      .getByRole('navigation', { name: 'Project sections' })
      .getByRole('link')
      .count(),
    6,
  )
  await owner
    .getByRole('list', { name: 'Project stages', exact: true })
    .getByText('Brief agreed', { exact: true })
    .waitFor()
  assert.equal(
    await owner
      .locator('.project-stage-tracker [aria-current=step]')
      .innerText(),
    '1\nBrief agreed',
  )
  await owner
    .getByRole('region', { name: 'Sign-offs', exact: true })
    .getByText('0 of 3 approved', { exact: true })
    .waitFor()
  await owner
    .getByText(
      'No client approver yet. Invite one so they can agree the brief.',
      { exact: true },
    )
    .waitFor()
  await header(owner).getByRole('link', { name: 'Design', exact: true }).click()
  await modal(owner, 'Agree the brief first').waitFor()
  assert(new URL(owner.url()).pathname.endsWith('/overview'))
  await modal(owner, 'Agree the brief first')
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  await owner.goto(project(fresh) + '/designs')
  await owner
    .getByRole('heading', {
      name: 'Agree the brief before design work',
      exact: true,
    })
    .waitFor()
  await owner.goto(project(fresh) + '/overview')
  await header(owner)
    .getByRole('button', { name: 'Invite client', exact: true })
    .click()
  const invite = modal(owner, 'Invite people')
  assert(
    await invite
      .getByRole('radio', { name: 'Client / external', exact: true })
      .isChecked(),
  )
  assert(
    await invite
      .getByRole('radio', { name: 'Team member', exact: true })
      .isDisabled(),
  )
  assert.equal(await invite.getByRole('button', { name: 'Project', exact: true }).getAttribute('aria-description'), 'Northgate Flagship')
  assert(await invite.getByRole('radio', { name: 'Approver', exact: true }).isChecked())
  const email = `project-client-${stamp}@example.test`
  await invite.getByLabel('Emails', { exact: true }).fill(email)
  await invite
    .getByRole('button', { name: 'Send invite', exact: true })
    .click()
  await invite.getByRole('button', { name: 'Done', exact: true }).click()
  await owner
    .getByRole('region', { name: 'Project people', exact: true })
    .getByText(email, { exact: true })
    .waitFor()
  assert.equal(
    await owner
      .getByText(
        'No client approver yet. Invite one so they can agree the brief.',
        { exact: true },
      )
      .count(),
    0,
  )
  await owner
    .getByRole('region', { name: 'Project details', exact: true })
    .getByRole('button', { name: 'Edit details', exact: true })
    .click()
  await modal(owner, 'Edit project')
    .getByLabel(/^Name/)
    .fill('Northgate Flagship updated')
  await modal(owner, 'Edit project')
    .getByRole('button', { name: 'Save changes', exact: true })
    .click()
  await header(owner)
    .getByRole('heading', { name: 'Northgate Flagship updated', exact: true })
    .waitFor()
  await owner
    .getByRole('region', { name: 'Project activity', exact: true })
    .getByRole('link', { name: 'View all', exact: true })
    .click()
  await modal(owner, 'Project activity')
    .locator('.project-activity-list li')
    .first()
    .waitFor()
  assert(
    !/project · participant · added|project\.participant\.added/.test(
      await modal(owner, 'Project activity').innerText(),
    ),
  )
  await modal(owner, 'Project activity')
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  await owner.screenshot({ path: 'ops/.tmp/project-overview-new-desktop.png' })
  const before = ok(
    await ownerApi.rpc('get_project_journey', { p_project_id: fresh }),
  )
  await header(owner)
    .getByRole('button', { name: 'Project actions', exact: true })
    .click()
  await owner
    .getByRole('menuitem', { name: 'Put on hold', exact: true })
    .click()
  await modal(owner, 'Put this project on hold?')
    .getByRole('button', { name: 'Confirm', exact: true })
    .click()
  await header(owner).getByText('On hold', { exact: true }).waitFor()
  assert.deepEqual(
    ok(await ownerApi.rpc('get_project_journey', { p_project_id: fresh })),
    before,
  )
  await header(owner)
    .getByRole('button', { name: 'Project actions', exact: true })
    .click()
  await owner
    .getByRole('menuitem', { name: 'Resume project', exact: true })
    .click()
  await modal(owner, 'Resume this project?')
    .getByRole('button', { name: 'Confirm', exact: true })
    .click()
  await header(owner).getByText('Active', { exact: true }).waitFor()
  await owner.goto(project(ready) + '/overview')
  await owner
    .getByRole('region', { name: 'Sign-offs', exact: true })
    .getByText('2 of 3 approved', { exact: true })
    .waitFor()
  await owner
    .getByRole('region', { name: 'Sign-offs', exact: true })
    .getByText(/Waiting on/)
    .waitFor()
  assert.equal(
    await header(owner)
      .getByRole('link', { name: 'Design', exact: true })
      .getAttribute('title'),
    null,
  )
  await header(owner)
    .getByRole('link', { name: 'Proposal', exact: true })
    .click()
  await header(owner)
    .getByRole('link', { name: 'Proposal', exact: true, current: 'page' })
    .waitFor()
  await owner.getByLabel('Proposal view', { exact: true }).waitFor()
  await owner.goto(project(ready) + '/overview')
  await owner.getByRole('region', { name: 'Next step', exact: true }).waitFor()
  await owner.screenshot({
    path: 'ops/.tmp/project-overview-waiting-desktop.png',
  })
  const client = await login(v.people.client, true)
  await client.goto(project(ready) + '/overview')
  await client
    .getByRole('region', { name: 'Next step', exact: true })
    .getByRole('link', { name: 'Review design', exact: true })
    .waitFor()
  assert.equal(
    await header(client)
      .getByRole('button', { name: 'Invite client', exact: true })
      .count(),
    0,
  )
  assert.equal(
    await header(client)
      .getByRole('button', { name: 'Project actions', exact: true })
      .count(),
    0,
  )
  assert(
    !(await client.locator('body').innerText()).includes(
      'PRIVATE FUTURE REVISION',
    ),
  )
  await client
    .getByRole('region', { name: 'Next step', exact: true })
    .getByRole('link', { name: 'Review design', exact: true })
    .click()
  await client.waitForURL((u) => u.pathname.endsWith('/approval/' + approval))
  assert.equal(
    await header(client)
      .getByRole('link', { name: 'Delivery', exact: true })
      .getAttribute('aria-current'),
    'page',
  )
  await client.goto(project(ready) + '/overview')
  await client.getByRole('region', { name: 'Next step', exact: true }).waitFor()
  assert(
    await client.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  )
  await client.screenshot({ path: 'ops/.tmp/project-overview-client-ipad.png' })
  const detail = ok(
    await clientApi.rpc('get_approval', { p_approval_request_id: approval }),
  )
  ok(
    await clientApi.rpc('respond_to_approval', {
      p_approver_slot_id: detail.slots.find(
        (s) => s.stakeholder_id === clientInvite.out_stakeholder_id,
      ).id,
      p_decision: 'approved',
      p_comment: 'Approved exact design',
    }),
  )
  await owner.reload()
  await owner
    .getByRole('region', { name: 'Sign-offs', exact: true })
    .getByText('3 of 3 approved', { exact: true })
    .waitFor()
  assert.equal(
    await owner
      .locator('.project-stage-tracker [aria-current=step]')
      .innerText(),
    '4\nDelivered',
  )
  const viewer = await login(v.people.viewer)
  await viewer.goto(project(ready) + '/overview')
  await viewer.getByRole('region', { name: 'Next step', exact: true }).waitFor()
  assert(
    !(await viewer.locator('body').innerText()).includes(
      'PRIVATE FUTURE REVISION',
    ),
  )
  assert(
    !(await viewer.locator('.project-overview').innerText()).includes(
      'Client elevation decision',
    ),
  )
  assert.equal(
    await viewer
      .getByRole('button', { name: 'Invite one', exact: true })
      .count(),
    0,
  )
  await owner.goto(project(fresh) + '/overview')
  await header(owner)
    .getByRole('button', { name: 'Project actions', exact: true })
    .click()
  await owner
    .getByRole('menuitem', { name: 'Mark complete', exact: true })
    .click()
  await modal(owner, 'Mark this project complete?')
    .getByRole('button', { name: 'Confirm', exact: true })
    .click()
  await header(owner).getByText('Completed', { exact: true }).waitFor()
  assert.deepEqual(
    ok(await ownerApi.rpc('get_project_journey', { p_project_id: fresh })),
    before,
  )
  await header(owner)
    .getByRole('button', { name: 'Project actions', exact: true })
    .click()
  await owner.getByRole('menuitem', { name: 'Archive', exact: true }).click()
  await modal(owner, 'Archive this project?')
    .getByRole('button', { name: 'Confirm', exact: true })
    .click()
  await owner.waitForURL((u) => u.pathname === '/projects')
  assert(
    ok(
      await service
        .from('projects')
        .select('archived_at')
        .eq('id', fresh)
        .single(),
    ).archived_at,
  )
  assert.deepEqual(errors, [])
  assert(future)
  console.log(
    'PASS project header/Overview, unique next steps, actual sign-offs, locked links/direct guards, client invite preset, edit/status/archive, activity sentences/history, desktop/iPad and private-version boundaries',
  )
} catch (e) {
  for (const c of contexts)
    for (const p of c.pages()) {
      console.log(p.url(), (await p.locator('body').innerText()).slice(-6500))
      await p.screenshot({
        path:
          'ops/.tmp/project-page-ui-failure-' + contexts.indexOf(c) + '.png',
      })
    }
  throw e
} finally {
  await browser.close()
}
