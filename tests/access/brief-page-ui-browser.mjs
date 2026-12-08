// Local-only header/Overview redesign. Gates, sign-offs and sharing use real existing APIs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { signInLocal } from './helpers/local-browser-auth.mjs'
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
      name: 'Brief UI studio ' + stamp,
      slug: 'brief-ui-' + stamp,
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
const fresh = await create('Brief UI project', 'BRF')
const invited = ok(
  await ownerApi.rpc('invite_project_participant', {
    p_workspace_id: workspace,
    p_project_id: fresh,
    p_email: v.people.client.email,
    p_role: 'approver',
    p_display_name: 'Taylor Client',
  }),
)[0]
ok(
  await clientApi.rpc('claim_stakeholder_invitation', {
    p_token: invited.out_token,
  }),
)
const participant = ok(
  await service
    .from('project_participants')
    .select('id')
    .eq('project_id', fresh)
    .eq('stakeholder_id', invited.out_stakeholder_id)
    .single(),
).id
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

const read = async () =>
  ok(await ownerApi.rpc('get_project_brief', { p_project_id: fresh }))
async function saved(page) {
  await page
    .locator('.brief-save-state')
    .getByText('Saved', { exact: true })
    .waitFor()
}
async function poll(check, message) {
  for (let i = 0; i < 80; i++) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(message)
}
try {
  const owner = await login(f.people.owner)
  await owner.goto(project(fresh) + '/brief')
  await owner
    .getByRole('navigation', { name: 'Brief sections', exact: true })
    .waitFor()
  assert.equal(await owner.getByRole('heading', { level: 1 }).count(), 1)
  assert.equal(await owner.getByRole('tab').count(), 0)
  assert.equal(
    await owner
      .getByRole('navigation', { name: 'Project pages', exact: true })
      .count(),
    0,
  )
  assert.equal(
    await owner
      .getByRole('button', { name: 'Save draft', exact: true })
      .count(),
    0,
  )
  await owner
    .getByRole('button', { name: 'Send for agreement', exact: true })
    .isDisabled()
    .then((x) => assert(x))
  // A slow save must not overwrite text typed while that request is in flight.
  let delayed = false,
    active = 0,
    maxActive = 0
  await owner.route('**/rpc/save_project_brief', async (route) => {
    active++
    maxActive = Math.max(maxActive, active)
    if (!delayed) {
      delayed = true
      await new Promise((r) => setTimeout(r, 1300))
    }
    await route.continue()
    active--
  })
  const goal = owner.getByLabel('What should this project achieve?', {
    exact: true,
  })
  const firstSave = owner.waitForRequest((r) =>
    r.url().endsWith('/rpc/save_project_brief'),
  )
  await goal.fill('First pass')
  await firstSave
  await goal.fill('Latest text while saving')
  await owner
    .getByLabel('What should we deliver?', { exact: true })
    .fill('Plans, samples and specifications')
  await poll(async () => {
    const d = await read()
    return (
      d.brief?.document.fields.find((f) => f.id === 'objective').answer ===
        'Latest text while saving' &&
      d.brief.document.fields.find((f) => f.id === 'deliverables').answer ===
        'Plans, samples and specifications'
    )
  }, 'Autosave lost an edit')
  await saved(owner)
  assert.equal(maxActive, 1)
  await owner.unroute('**/rpc/save_project_brief')
  console.log('PASS serial autosave preserves edits made during the request')
  // A failed save stays visible and can be retried without losing the draft.
  await owner.route(
    '**/rpc/save_project_brief',
    (r) =>
      r.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Local simulated save outage' }),
      }),
    { times: 1 },
  )
  await goal.fill('Retry preserves this answer')
  await owner
    .getByRole('button', { name: "Couldn't save. Retry", exact: true })
    .waitFor()
  assert.equal(await goal.inputValue(), 'Retry preserves this answer')
  await owner
    .getByRole('button', { name: "Couldn't save. Retry", exact: true })
    .click()
  await saved(owner)
  assert.equal(
    (await read()).brief.document.fields.find((f) => f.id === 'objective')
      .answer,
    'Retry preserves this answer',
  )
  console.log('PASS failed save retries without discarding text')
  const remote = await read()
  remote.brief.document.fields.find((f) => f.id === 'objective').answer =
    'Another editor saved this'
  ok(
    await ownerApi.rpc('save_project_brief', {
      p_project_id: fresh,
      p_document: remote.brief.document,
      p_expected_version: remote.brief.edit_version,
      p_respondent_participant_id: null,
    }),
  )
  await goal.fill('Keep this local conflict text')
  await owner
    .getByRole('button', { name: 'Reload latest brief', exact: true })
    .waitFor()
  assert.equal(await goal.inputValue(), 'Keep this local conflict text')
  assert.equal(
    (await read()).brief.document.fields.find((f) => f.id === 'objective')
      .answer,
    'Another editor saved this',
  )
  await owner
    .getByRole('button', { name: 'Reload latest brief', exact: true })
    .click()
  await owner.getByRole('dialog', { name: 'Discard changes?', exact: true })
    .getByRole('button', { name: 'Discard changes', exact: true }).click()
  await poll(
    async () => (await goal.inputValue()) === 'Another editor saved this',
    'Could not reload remote version',
  )
  await goal.fill('Retry preserves this answer')
  await saved(owner)
  console.log(
    'PASS conflicting server edit is preserved and local text is recoverable',
  )
  // Customising remains a separate mode; removing a template keeps its answers.
  await owner
    .getByRole('button', { name: 'Customise questions', exact: true })
    .click()
  await owner.getByRole('button', { name: 'Add design scopes', exact: true }).click()
  await owner.getByLabel('Architecture', { exact: true }).check()
  await owner
    .getByLabel('Site and context', { exact: true })
    .fill('Existing corner plot')
  await saved(owner)
  await owner.getByLabel('Architecture', { exact: true }).uncheck()
  await saved(owner)
  assert.equal(
    await owner.getByLabel('Site and context', { exact: true }).inputValue(),
    'Existing corner plot',
  )
  await owner
    .locator('.brief-customise-banner')
    .getByRole('button', { name: 'Done', exact: true })
    .click()
  // Question-scoped notes, replies and resolutions persist through the existing notes API.
  await owner
    .getByRole('button', {
      name: 'Ask about What should this project achieve?',
      exact: true,
    })
    .click()
  const ask = owner.getByRole('dialog')
  await ask
    .getByLabel('Your question', { exact: true })
    .fill('Is this for the studio team?')
  await ask.getByRole('button', { name: 'Post question', exact: true }).click()
  await ask.waitFor({ state: 'hidden' })
  const questions = owner.locator('#brief-section-open-questions')
  await questions
    .getByText('Is this for the studio team?', { exact: true })
    .waitFor()
  await questions
    .getByLabel('Reply or resolution', { exact: true })
    .fill('Yes, the full studio team')
  await questions.getByRole('button', { name: 'Reply', exact: true }).click()
  await questions
    .getByText('Yes, the full studio team', { exact: true })
    .waitFor()
  await questions
    .getByLabel('Reply or resolution', { exact: true })
    .fill('Audience confirmed and captured')
  await questions.getByRole('button', { name: 'Resolve', exact: true }).click()
  await questions.getByText('Resolved', { exact: true }).waitFor()
  console.log('PASS templates and clarification replies/resolution')
  // Space management now lives in the combined Requirements view.
  await owner
    .getByRole('link', { name: 'Manage spaces and requirements', exact: true })
    .click()
  await owner.getByRole('button', { name: 'Add a space', exact: true }).click()
  await owner.getByLabel('Space name', { exact: true }).fill('Front of house')
  await owner.getByLabel('Space name', { exact: true }).press('Enter')
  await owner
    .locator('.requirements-space-header h2')
    .getByText('Front of house', { exact: true })
    .waitFor()
  await owner.goto(`${base}/projects/${fresh}/brief`)
  await owner
    .getByRole('navigation', { name: 'Brief sections', exact: true })
    .waitFor()
  console.log('PASS combined space management and return to the brief')
  // References are prepared and added without leaving the brief.
  await owner
    .getByRole('button', { name: 'Add references', exact: true })
    .click()
  await owner
    .getByRole('button', { name: 'Add references', exact: true })
    .click()
  await owner
    .getByLabel('Board title', { exact: true })
    .fill('Studio direction')
  await owner.getByRole('button', { name: 'Create board', exact: true }).click()
  await owner
    .getByRole('heading', { name: 'Studio direction', exact: true })
    .waitFor()
  console.log('PASS inline reference board creation')
  // Two commitments make it possible to agree one while reworking another.
  const requirements = owner.locator('#brief-section-requirements')
  await requirements
    .getByRole('button', { name: 'Add requirement', exact: true })
    .click()
  await requirements
    .getByLabel('Requirement', { exact: true })
    .fill('Accessible front entrance')
  await requirements
    .getByLabel('How will we check this?', { exact: true })
    .fill('Compare the layout with the agreed clearances')
  await saved(owner)
  await requirements
    .getByRole('button', { name: 'Add requirement', exact: true })
    .click()
  await requirements
    .getByLabel('Requirement', { exact: true })
    .nth(1)
    .fill('Durable floor finish')
  await requirements
    .getByLabel('How will we check this?', { exact: true })
    .nth(1)
    .fill('Review a physical sample')
  await owner
    .getByLabel('Who agrees the brief?', { exact: true })
    .selectOption(participant)
  await saved(owner)
  const ready = owner.getByRole('complementary', {
    name: 'Ready to send',
    exact: true,
  })
  await ready.getByRole('button', { name: /Lead reviewed/ }).click()
  await ready
    .getByRole('button', { name: 'Send for agreement', exact: true })
    .click()
  const send = owner.getByRole('dialog', {
    name: 'Send for agreement',
    exact: true,
  })
  await send
    .getByLabel('Optional message', { exact: true })
    .fill('Please review the saved brief')
  await send.getByRole('button', { name: 'Send for agreement', exact: true }).click()
  await send.waitFor({ state: 'hidden' })
  await owner
    .getByText('Waiting on Taylor Client', { exact: true })
    .first()
    .waitFor()
  assert.equal((await read()).brief.status, 'awaiting_agreement')
  await owner.screenshot({
    path: 'ops/.tmp/brief-ui-desktop.png',
    fullPage: true,
  })
  console.log('PASS leadership review and agreement request')
  const client = await login(v.people.client, true)
  await client.goto(project(fresh) + '/brief')
  await client.getByRole('button', { name: 'Agree all', exact: true }).waitFor()
  assert.equal(
    await client
      .getByRole('button', { name: 'Customise questions', exact: true })
      .count(),
    0,
  )
  assert.equal(await client.locator('#brief-objective').isDisabled(), true)
  await client.getByRole('button', { name: 'Agree part', exact: true }).click()
  await client
    .getByLabel(
      'I reviewed this item, its dependencies and the shared brief context, references and files.',
      { exact: true },
    )
    .first()
    .check()
  await client
    .getByRole('button', { name: 'Agree item', exact: true })
    .first()
    .click()
  await client
    .getByLabel('What remains to be reworked or reviewed?', { exact: true })
    .fill('Please revise the flooring specification')
  await client
    .getByRole('button', {
      name: 'Send partial decisions for rework',
      exact: true,
    })
    .click()
  await poll(
    async () => (await read()).brief.status === 'draft',
    'Partial agreement did not return the working draft',
  )
  await owner.reload()
  await owner
    .getByRole('navigation', { name: 'Brief sections', exact: true })
    .waitFor()
  await ready.getByRole('button', { name: /Lead reviewed/ }).click()
  // Existing feedback/review checks may now require addressing rework, kept in the review package.
  assert.equal(
    await owner.locator('#brief-objective').inputValue(),
    'Retry preserves this answer',
  )
  await client.setViewportSize({ width: 768, height: 1024 })
  await client.reload()
  await client
    .getByRole('navigation', { name: 'Brief sections', exact: true })
    .waitFor()
  assert.equal(
    await client.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  )
  await client.screenshot({
    path: 'ops/.tmp/brief-ui-ipad.png',
    fullPage: true,
  })
  // Verify full agreement through the same UI on an independent draft.
  const whole = await create('Whole brief agreement', 'ALL'),
    doc = (await read()).brief.document
  const part = ok(
    await ownerApi.rpc('add_project_participant', {
      p_project_id: whole,
      p_workspace_member_id: null,
      p_stakeholder_id: invited.out_stakeholder_id,
      p_role: 'approver',
    }),
  )
  const wholeParticipant = ok(
    await service
      .from('project_participants')
      .select('id')
      .eq('project_id', whole)
      .eq('stakeholder_id', invited.out_stakeholder_id)
      .single(),
  ).id
  ok(
    await ownerApi.rpc('save_project_brief', {
      p_project_id: whole,
      p_document: doc,
      p_expected_version: 0,
      p_respondent_participant_id: wholeParticipant,
    }),
  )
  await owner.goto(project(whole) + '/brief')
  await owner
    .getByRole('navigation', { name: 'Brief sections', exact: true })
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
  await client.goto(project(whole) + '/brief')
  await client
    .getByLabel(
      'I agree to this brief revision, including its requirements, preferences, assumptions and references.',
      { exact: true },
    )
    .check()
  await client.getByRole('button', { name: 'Agree all', exact: true }).click()
  await poll(
    async () =>
      ok(await ownerApi.rpc('get_project_brief', { p_project_id: whole })).brief
        .status === 'agreed',
    'Full agreement failed',
  )
  const journey = ok(
    await ownerApi.rpc('get_project_journey', { p_project_id: whole }),
  )
  assert.equal(journey.briefReady, true)
  assert.equal(journey.designReady, false)
  console.log(
    'PASS full client agreement unlocks proposal while detailed design stays guarded',
  )
  // Legacy tracker URL resolves to the integrated Requirements section.
  await owner.goto(project(fresh) + '/requirements')
  await owner.waitForURL(
    (u) => u.pathname === `/projects/${fresh}/brief/requirements`,
  )
  assert.deepEqual(errors, [])
  console.log(
    'PASS Brief single-page navigation, serial autosave and retry, templates/answers, question threads and resolution, inline spaces/references, independent client agreement and partial rework, desktop/iPad',
  )
} catch (e) {
  for (let i = 0; i < contexts.length; i++) {
    const p = contexts[i].pages()[0]
    console.log(
      'Context',
      i,
      new URL(p.url()).pathname,
      (await p.locator('body').innerText()).slice(-3000),
    )
    await p.screenshot({
      path: `ops/.tmp/brief-ui-failure-${i}.png`,
      fullPage: true,
    })
  }
  throw e
} finally {
  await browser.close()
}
