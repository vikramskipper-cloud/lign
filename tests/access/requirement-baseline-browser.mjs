import { signInLocal } from './helpers/local-browser-auth.mjs'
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
const fresh = await create('Baseline UI project', 'BUI')
const requirement = ok(
  await ownerApi.rpc('create_requirement_with_areas', {
    p_project_id: fresh,
    p_workspace_id: workspace,
    p_title: 'Entrance width',
    p_description: 'Acceptance: Check 1000 mm clearance',
    p_status: 'draft',
  }),
)[0].out_requirement_id
const invite = ok(
  await ownerApi.rpc('invite_project_participant', {
    p_workspace_id: workspace,
    p_project_id: fresh,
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
const participant = ok(
  await service
    .from('project_participants')
    .select('id')
    .eq('project_id', fresh)
    .eq('stakeholder_id', invite.out_stakeholder_id)
    .single(),
).id
const secondInvite = ok(
  await ownerApi.rpc('invite_project_participant', {
    p_workspace_id: workspace,
    p_project_id: fresh,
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
  projectPath = (id) => `${base}/workspace/${workspace}/project/${id}`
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

const path = `${base}/projects/${fresh}/brief`,
  dialog = (p) =>
    p.getByRole('dialog', { name: 'Requirement details', exact: true })
try {
  const owner = await login(f.people.owner)
  await owner.goto(path + '/requirements')
  await owner.getByRole('button', { name: 'Add a space', exact: true }).click()
  await owner.getByLabel('Space name', { exact: true }).fill('Front of house')
  await owner
    .locator('.requirements-space-edit')
    .getByRole('button', { name: 'Save', exact: true })
    .click()
  await owner.locator('.requirements-space-edit').waitFor({ state: 'hidden' })
  await owner.getByRole('button', { name: '+ Add space', exact: true }).click()
  await owner.getByLabel('Space name', { exact: true }).fill('Counter')
  await owner
    .locator('.requirements-space-edit')
    .getByRole('button', { name: 'Save', exact: true })
    .click()
  await owner.locator('.requirements-space-edit').waitFor({ state: 'hidden' })
  let spaces = ok(
    await ownerApi.rpc('get_project_areas', { p_project_id: fresh }),
  ).areas
  assert.equal(
    spaces.find((a) => a.name === 'Counter').path,
    'Front of house / Counter',
  )
  await owner
    .getByRole('button', { name: 'Actions for Counter', exact: true })
    .click()
  await owner.getByRole('menuitem', { name: 'Move', exact: true }).click()
  await owner.getByLabel('Parent space', { exact: true }).selectOption('')
  await owner.getByRole('button', { name: 'Move space', exact: true }).click()
  await owner
    .getByRole('dialog', { name: 'Move Counter', exact: true })
    .waitFor({ state: 'hidden' })
  await owner
    .getByRole('button', { name: 'Actions for Counter', exact: true })
    .click()
  await owner
    .getByRole('menuitem', { name: 'Edit details', exact: true })
    .click()
  await owner.getByLabel('Area', { exact: true }).fill('24')
  await owner.getByLabel('Dimensions', { exact: true }).fill('4 × 6 m')
  await owner
    .getByLabel('Notes', { exact: true })
    .fill('Retain the counter service point')
  await owner.getByRole('button', { name: 'Save details', exact: true }).click()
  await owner.getByText('24 m²', { exact: true }).waitFor()
  const front = spaces.find((a) => a.name === 'Front of house'),
    counter = spaces.find((a) => a.name === 'Counter')
  await owner
    .locator(`[data-space="${front.id}"]`)
    .dragTo(owner.locator(`[data-space="${counter.id}"]`))
  await owner.waitForFunction(
    () => !document.querySelector('.requirements-error'),
  )
  await owner
    .getByRole('button', { name: 'Actions for Front of house', exact: true })
    .click()
  await owner.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await owner.getByRole('button', { name: 'Delete space', exact: true }).click()
  await owner
    .getByRole('dialog', { name: 'Delete Front of house?', exact: true })
    .waitFor({ state: 'hidden' })
  await owner.locator('[data-space="project"]').click()
  await owner
    .getByRole('region', { name: 'Space requirements', exact: true })
    .getByRole('button', { name: /^Entrance width/ })
    .click()
  await dialog(owner)
    .getByLabel('Comment on this requirement', { exact: true })
    .fill('Confirm against the site survey')
  await dialog(owner).getByRole('button', { name: 'Post', exact: true }).click()
  await dialog(owner)
    .getByText('Confirm against the site survey', { exact: true })
    .waitFor()
  await dialog(owner)
    .getByRole('button', { name: 'Include in brief', exact: true })
    .click()
  await dialog(owner).getByText('Proposed in brief', { exact: true }).waitFor()
  await dialog(owner)
    .getByLabel('How will this be checked?', { exact: true })
    .fill('Inspect a dimensioned 1000 mm opening')
  await dialog(owner)
    .getByRole('button', { name: 'Save changes', exact: true })
    .click()
  await dialog(owner).waitFor({ state: 'hidden' })
  await owner.goto(path)
  await owner
    .getByLabel('What should this project achieve?', { exact: true })
    .fill('An accessible workplace')
  await owner
    .getByLabel('What should we deliver?', { exact: true })
    .fill('Plans and samples')
  for (const choice of await owner
    .locator('#brief-approver input[type=checkbox]')
    .all())
    await choice.check()
  await owner
    .locator('.brief-save-state')
    .getByText('Saved', { exact: true })
    .waitFor()
  assert.equal(
    await owner
      .locator('#brief-section-requirements')
      .getByLabel('Requirement', { exact: true })
      .count(),
    0,
  )
  await owner
    .locator('#brief-section-requirements')
    .getByRole('link', { name: 'Edit in Requirements', exact: true })
    .waitFor()
  await owner
    .getByRole('complementary', { name: 'Ready to send', exact: true })
    .getByRole('button', { name: /Lead reviewed/ })
    .click()
  await owner
    .getByRole('button', { name: 'Send for agreement', exact: true })
    .click()
  await owner
    .getByRole('dialog', { name: 'Send for agreement', exact: true })
    .getByRole('button', { name: 'Send for agreement', exact: true })
    .click()
  await owner
    .getByRole('dialog', { name: 'Send for agreement', exact: true })
    .waitFor({ state: 'hidden' })
  const client = await login(v.people.client)
  await client.goto(path)
  await client
    .getByLabel(
      'I agree to this brief revision, including its requirements, preferences, assumptions and references.',
      { exact: true },
    )
    .check()
  await client.getByRole('button', { name: 'Agree all', exact: true }).click()
  await client.getByText('1 of 2 agreed', { exact: true }).waitFor()
  const secondClient = await login(v.people.viewer, true)
  await secondClient.goto(path)
  await secondClient
    .getByLabel(
      'I agree to this brief revision, including its requirements, preferences, assumptions and references.',
      { exact: true },
    )
    .check()
  await secondClient
    .getByRole('button', { name: 'Agree all', exact: true })
    .click()
  await secondClient.getByText('2 of 2 agreed', { exact: true }).waitFor()
  await owner.goto(path + '/requirements')
  await owner
    .getByRole('region', { name: 'Space requirements', exact: true })
    .getByRole('button', { name: /^Entrance width/ })
    .click()
  await dialog(owner)
    .getByLabel('Review note', { exact: true })
    .fill('Reviewed the client-agreed width and retained design scope.')
  await dialog(owner)
    .getByLabel('I reviewed the agreed requirement and any working changes.', {
      exact: true,
    })
    .check()
  await dialog(owner)
    .getByRole('button', { name: 'Apply agreed requirement', exact: true })
    .click()
  await dialog(owner).waitFor({ state: 'hidden' })
  await owner.getByText('Agreed in brief', { exact: true }).waitFor()
  assert.equal(
    ok(
      await service
        .from('requirements')
        .select('status')
        .eq('id', requirement)
        .single(),
    ).status,
    'active',
  )
  assert.equal(
    ok(await service.from('requirements').select('id').eq('project_id', fresh))
      .length,
    1,
  )
  assert.deepEqual(errors, [])
  console.log(
    'PASS desktop/iPad: nested spaces, move/details/shared order/delete, comments, canonical requirement, two-client agreement, same-record activation',
  )
} catch (e) {
  for (let i = 0; i < contexts.length; i++) {
    const p = contexts[i].pages()[0]
    console.log(
      'Context',
      i,
      (await p.locator('body').innerText()).slice(-2500),
    )
    await p.screenshot({
      path: `ops/.tmp/baseline-ui-failure-${i}.png`,
      fullPage: true,
    })
  }
  throw e
} finally {
  await browser.close()
}
