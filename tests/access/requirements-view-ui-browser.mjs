// Local-only header/Overview redesign. Gates, sign-offs and sharing use real existing APIs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { ensureAcceptedProposal } from './agree-brief.mjs'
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
      name: 'Requirements UI studio ' + stamp,
      slug: 'requirements-ui-' + stamp,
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
const fresh = await create('Requirements UI project', 'REQ')
const area = async (name, parent = null) =>
  ok(
    await ownerApi.rpc('save_project_area', {
      p_project_id: fresh,
      p_name: name,
      p_kind: 'Space',
      p_parent_id: parent,
    }),
  )
const front = await area('Front of house'),
  counter = await area('Counter', front),
  seating = await area('Seating', front),
  kitchen = await area('Kitchen'),
  washrooms = await area('Washrooms')
const req = async (title, areas = [], check = '', status = 'active') =>
  ok(
    await ownerApi.rpc('create_requirement_with_areas', {
      p_project_id: fresh,
      p_workspace_id: workspace,
      p_title: title,
      p_area_ids: areas,
      p_status: status,
      p_description: check
        ? 'Site detail\n\nAcceptance: ' +
          check +
          '\n\nAreas at agreement: Fixture snapshot'
        : 'Site detail',
    }),
  )[0].out_requirement_id
const globalReq = await req(
    'Global fire strategy',
    [],
    'Review with the consultant',
  ),
  frontReq = await req(
    'Accessible front entrance',
    [front],
    'Measure entrance clearances',
  ),
  counterReq = await req(
    'Counter height',
    [counter],
    'Check a dimensioned elevation',
    'draft',
  ),
  kitchenReq = await req('Durable kitchen surface', [kitchen]),
  multiReq = await req(
    'Consistent material finish',
    [front, kitchen],
    'Compare the samples',
  )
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

const canonical = `${base}/projects/${fresh}/brief`,
  tree = (p) => p.getByRole('navigation', { name: 'Spaces', exact: true }),
  list = (p) =>
    p.getByRole('region', { name: 'Space requirements', exact: true })
async function choose(p, name) {
  await tree(p)
    .getByRole('button', { name: new RegExp('^' + name + '(?:\\s*[0-9]+)?$') })
    .click()
  await p
    .locator('.requirements-space-header h2')
    .getByText(name, { exact: true })
    .waitFor()
}
async function openRow(p, title) {
  await list(p)
    .getByRole('button', { name: new RegExp('^' + title) })
    .click()
  await p
    .getByRole('dialog', { name: 'Requirement details', exact: true })
    .waitFor()
  await p
    .getByRole('dialog', { name: 'Requirement details', exact: true })
    .getByLabel('How will this be checked?', { exact: true })
    .waitFor()
  return p.getByRole('dialog', { name: 'Requirement details', exact: true })
}
try {
  const owner = await login(f.people.owner)
  await owner.goto(canonical + '/requirements')
  await tree(owner).waitFor()
  await list(owner).waitFor()
  assert.equal(await owner.getByRole('heading', { level: 1 }).count(), 1)
  assert.equal(
    await owner
      .getByRole('navigation', { name: 'Project pages', exact: true })
      .count(),
    0,
  )
  await owner
    .getByRole('navigation', { name: 'Brief views', exact: true })
    .getByRole('link', { name: /Requirements 5/ })
    .waitFor()
  await list(owner)
    .getByRole('button', { name: /^Global fire strategy/ })
    .waitFor()
  assert.equal(
    await list(owner)
      .getByRole('button', { name: /^Counter height/ })
      .count(),
    0,
  )
  await choose(owner, 'Counter')
  await list(owner)
    .getByRole('button', { name: /^Counter height/ })
    .waitFor()
  await owner.getByText('ALSO APPLIES HERE', { exact: true }).waitFor()
  for (const title of [
    'Accessible front entrance',
    'Global fire strategy',
    'Consistent material finish',
  ])
    await list(owner)
      .getByRole('button', { name: new RegExp('^' + title) })
      .waitFor()
  assert.equal(
    await list(owner)
      .getByRole('button', { name: /Durable kitchen surface/ })
      .count(),
    0,
  )
  assert.equal(
    await owner
      .locator('.is-inherited')
      .getByRole('button', { name: /Actions for/ })
      .count(),
    0,
  )
  // Opening inherited work selects its actual parent space.
  const inherited = await openRow(owner, 'Accessible front entrance')
  assert.equal(new URL(owner.url()).searchParams.get('space'), front)
  await inherited.getByRole('button', { name: 'Close', exact: true }).click()
  await choose(owner, 'Counter')
  // Quick-add keeps focus and saves a real draft scoped to the selected space.
  const add = owner.getByLabel('Add a requirement to Counter', { exact: true })
  await add.fill('Counter edge radius')
  await add.press('Enter')
  await list(owner)
    .getByRole('button', { name: /^Counter edge radius/ })
    .waitFor()
  assert.equal(await add.inputValue(), '')
  assert.equal(await add.evaluate((e) => e === document.activeElement), true)
  let drawer = await openRow(owner, 'Counter edge radius')
  await drawer
    .getByLabel('How will this be checked?', { exact: true })
    .fill('Inspect the production sample')
  await drawer
    .getByRole('button', { name: 'Save changes', exact: true })
    .click()
  await drawer.waitFor({ state: 'hidden' })
  const added = ok(
    await service
      .from('requirements')
      .select('id,description,status')
      .eq('project_id', fresh)
      .eq('title', 'Counter edge radius')
      .single(),
  )
  assert.equal(added.status, 'draft')
  assert.match(added.description, /Acceptance: Inspect the production sample/)
  await owner
    .getByRole('button', {
      name: 'Actions for Counter edge radius',
      exact: true,
    })
    .click()
  await owner
    .getByRole('menuitem', { name: 'Mark active', exact: true })
    .click()
  await list(owner)
    .getByRole('button', { name: /^Counter edge radius/ })
    .locator('..')
    .getByText('Active', { exact: true })
    .waitFor()
  console.log('PASS quick-add, drawer checks and activation')
  // Move this requirement and preserve the separate design applicability system.
  drawer = await openRow(owner, 'Counter edge radius')
  await drawer
    .getByRole('checkbox', { name: 'Front of house / Counter', exact: true })
    .uncheck()
  await drawer.getByRole('checkbox', { name: 'Kitchen', exact: true }).check()
  await drawer
    .getByRole('button', { name: 'Save changes', exact: true })
    .click()
  await drawer.waitFor({ state: 'hidden' })
  assert.equal(
    await list(owner)
      .getByRole('button', { name: /^Counter edge radius/ })
      .count(),
    0,
  )
  await choose(owner, 'Kitchen')
  await list(owner)
    .getByRole('button', { name: /^Counter edge radius/ })
    .waitFor()
  await owner.goto(canonical)
  const incomplete = owner
    .getByRole('complementary', { name: 'Ready to send', exact: true })
    .getByRole('button', {
      name: 'Requirements have clear checks',
      exact: true,
    })
  await incomplete.waitFor()
  assert.equal(
    await incomplete
      .locator('svg')
      .getAttribute('class')
      .then((c) => c.includes('brief-success')),
    false,
  )
  await owner.goto(canonical + '/requirements?space=' + kitchen)
  drawer = await openRow(owner, 'Durable kitchen surface')
  await drawer
    .getByLabel('How will this be checked?', { exact: true })
    .fill('Inspect the installed sample')
  await drawer
    .getByRole('button', { name: 'Save changes', exact: true })
    .click()
  await drawer.waitFor({ state: 'hidden' })
  assert.equal(
    ok(
      await service
        .from('requirements')
        .select('status')
        .eq('id', added.id)
        .single(),
    ).status,
    'active',
  )
  // Current checks map directly to the Brief checklist, without changing approval gates.
  await owner.goto(canonical)
  const readiness = owner.getByRole('complementary', {
    name: 'Ready to send',
    exact: true,
  })
  await readiness
    .getByRole('button', {
      name: 'Requirements have clear checks',
      exact: true,
    })
    .waitFor()
  await readiness
    .getByRole('button', {
      name: 'Requirements have clear checks',
      exact: true,
    })
    .locator('svg.brief-success')
    .waitFor()
  assert.equal(
    await readiness
      .getByRole('button', {
        name: 'Requirements have clear checks',
        exact: true,
      })
      .locator('svg')
      .getAttribute('class')
      .then((c) => c.includes('brief-success')),
    true,
  )
  await readiness
    .getByRole('button', {
      name: 'Requirements have clear checks',
      exact: true,
    })
    .click()
  await owner.waitForURL((u) => u.pathname.endsWith('/brief/requirements'))
  console.log('PASS direct/inherited scope and Active-check readiness')
  // Inline add under the selected space; rename and keyboard navigation.
  await choose(owner, 'Counter')
  await owner.getByRole('button', { name: 'Add a space', exact: true }).click()
  await owner.getByLabel('Space name', { exact: true }).fill('Counter display')
  await owner.getByLabel('Space name', { exact: true }).press('Enter')
  await owner
    .locator('.requirements-space-header h2')
    .getByText('Counter display', { exact: true })
    .waitFor()
  await owner
    .getByRole('button', { name: 'Actions for Counter display', exact: true })
    .click()
  await owner.getByRole('menuitem', { name: 'Rename', exact: true }).click()
  await owner.getByLabel('Space name', { exact: true }).fill('Display shelf')
  await owner.getByLabel('Space name', { exact: true }).press('Enter')
  await owner
    .locator('.requirements-space-header h2')
    .getByText('Display shelf', { exact: true })
    .waitFor()
  const shelf = ok(
    await ownerApi.rpc('get_project_areas', { p_project_id: fresh }),
  ).areas.find((a) => a.name === 'Display shelf')
  assert.equal(shelf.parent_area_id, counter)
  await tree(owner)
    .getByRole('button', { name: 'Display shelf', exact: true })
    .focus()
  await owner.keyboard.press('ArrowLeft')
  assert.equal(
    await owner.evaluate(() => document.activeElement.dataset.space),
    counter,
  )
  // Reorder siblings as a personal presentation preference, never re-parenting.
  const kitchenButton = tree(owner).getByRole('button', { name: /^Kitchen/ }),
    frontButton = tree(owner).getByRole('button', { name: /^Front of house/ })
  await kitchenButton.dragTo(frontButton)
  assert.equal(
    ok(
      await ownerApi.rpc('get_project_areas', { p_project_id: fresh }),
    ).areas.find((a) => a.id === kitchen).parent_area_id,
    null,
  )
  await owner.reload()
  await tree(owner).waitFor()
  assert.equal(
    await tree(owner).locator('[data-space]').nth(1).getAttribute('data-space'),
    kitchen,
  )
  // Delete a leaf after moving its directly assigned requirement to its parent.
  await choose(owner, 'Display shelf')
  await owner
    .getByLabel('Add a requirement to Display shelf', { exact: true })
    .fill('Shelf load rating')
  await owner
    .getByLabel('Add a requirement to Display shelf', { exact: true })
    .press('Enter')
  await list(owner)
    .getByRole('button', { name: /^Shelf load rating/ })
    .waitFor()
  await owner
    .getByRole('button', { name: 'Actions for Display shelf', exact: true })
    .click()
  await owner.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await owner
    .getByRole('dialog')
    .getByRole('button', { name: 'Delete space', exact: true })
    .click()
  await owner.getByRole('dialog').waitFor({ state: 'hidden' })
  await owner
    .locator('.requirements-space-header h2')
    .getByText('Counter', { exact: true })
    .waitFor()
  await list(owner)
    .getByRole('button', { name: /^Shelf load rating/ })
    .waitFor()
  console.log(
    'PASS inline spaces, rename, keyboard focus, sibling ordering and safe leaf deletion',
  )
  // Retired means the existing archived status; no new status values.
  await choose(owner, 'Kitchen')
  await owner
    .getByRole('button', {
      name: 'Actions for Counter edge radius',
      exact: true,
    })
    .click()
  assert.equal(
    await owner.getByRole('menuitem', { name: 'Retire', exact: true }).count(),
    0,
  )
  await owner.keyboard.press('Escape')
  const projectLead = await login(f.people.senior)
  await projectLead.goto(canonical + '/requirements?space=' + kitchen)
  await projectLead
    .getByRole('button', {
      name: 'Actions for Counter edge radius',
      exact: true,
    })
    .click()
  await projectLead
    .getByRole('menuitem', { name: 'Retire', exact: true })
    .click()
  await projectLead.getByRole('dialog', { name: 'Retire this requirement?', exact: true })
    .getByRole('button', { name: 'Retire requirement', exact: true }).click()
  await list(projectLead)
    .getByRole('button', { name: /^Counter edge radius/ })
    .waitFor({ state: 'hidden' })
  await owner.reload()
  await list(owner).waitFor()
  await owner
    .getByLabel('Show requirements', { exact: true })
    .selectOption('retired')
  await list(owner)
    .getByRole('button', { name: /^Counter edge radius/ })
    .waitFor()
  assert.equal(
    ok(
      await service
        .from('requirements')
        .select('status')
        .eq('id', added.id)
        .single(),
    ).status,
    'archived',
  )
  await owner
    .getByLabel('Show requirements', { exact: true })
    .selectOption('current')
  // Old routes all resolve to the merged view; references resolve to the document.
  for (const path of ['/requirements', '/requirements/areas']) {
    await owner.goto(project(fresh) + path)
    await owner.waitForURL(
      (u) => u.pathname === `/projects/${fresh}/brief/requirements`,
    )
  }
  await owner.goto(project(fresh) + '/references')
  await owner.waitForURL(
    (u) =>
      u.pathname === `/projects/${fresh}/brief` &&
      u.searchParams.get('step') === 'references',
  )
  await owner.goto(canonical + '/requirements?space=' + counter)
  await list(owner)
    .getByRole('button', { name: /^Counter height/ })
    .waitFor()
  await owner.screenshot({
    path: 'ops/.tmp/requirements-view-desktop.png',
    fullPage: true,
  })
  // Exercise real design applicability after the existing brief/proposal gates.
  const participant = ok(
    await service
      .from('project_participants')
      .select('id')
      .eq('project_id', fresh)
      .eq('stakeholder_id', invited.out_stakeholder_id)
      .single(),
  ).id
  await ensureAcceptedProposal(ownerApi, clientApi, fresh, participant, leadApi)
  const asset = ok(
    await leadApi
      .from('design_assets')
      .insert({
        workspace_id: workspace,
        project_id: fresh,
        name: 'Entry layout',
        created_by_profile_id: f.people.senior.userId,
      })
      .select('id')
      .single(),
  ).id
  await owner.goto(canonical + '/requirements?space=' + front)
  drawer = await openRow(owner, 'Accessible front entrance')
  await drawer.getByRole('checkbox', { name: /^Entry layout/ }).check()
  await drawer
    .locator('#requirement-design-applicability')
    .getByRole('button', { name: 'Save', exact: true })
    .click()
  await owner.getByText('Applicability updated', { exact: true }).waitFor()
  assert.deepEqual(
    ok(
      await service
        .from('requirement_design_assets')
        .select('design_asset_id')
        .eq('requirement_id', frontReq),
    ).map((x) => x.design_asset_id),
    [asset],
  )
  assert.deepEqual(
    ok(
      await service
        .from('requirement_areas')
        .select('area_id')
        .eq('requirement_id', frontReq),
    ).map((x) => x.area_id),
    [front],
  )
  await drawer
    .getByText('Comments are currently read-only.', { exact: true })
    .waitFor()
  assert.equal(
    await drawer.getByRole('button', { name: 'Post', exact: true }).count(),
    0,
  )
  await drawer.getByRole('button', { name: 'Close', exact: true }).click()
  console.log(
    'PASS existing design applicability and read-only comments; space scope remains independent',
  )
  // Client can read but cannot administer the tree or create/edit requirements.
  const client = await login(v.people.client, true)
  await client.goto(canonical + '/requirements?space=' + counter)
  await list(client).waitFor()
  await list(client).getByText('Check: Measure entrance clearances',{exact:true}).waitFor()
  assert.equal(
    await client
      .getByRole('button', { name: 'Add a space', exact: true })
      .count(),
    0,
  )
  assert.equal(
    await client
      .getByLabel('Add a requirement to Counter', { exact: true })
      .count(),
    0,
  )
  assert.equal(
    await client.getByRole('button', { name: /Actions for/ }).count(),
    0,
  )
  assert.equal(
    await client.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  )
  await client.screenshot({
    path: 'ops/.tmp/requirements-view-ipad.png',
    fullPage: true,
  })
  const noaccess = await login(f.people.outsider)
  await noaccess.goto(canonical + '/requirements')
  await noaccess.waitForURL((u) => u.pathname === '/projects')
  assert.equal(
    await noaccess
      .getByRole('heading', { name: 'Requirements UI project', exact: true })
      .count(),
    0,
  )
  assert.deepEqual(errors, [])
  console.log(
    'PASS merged Requirements: canonical/legacy URLs, direct/inherited scope, multi-area deduplication, drafts/checks/activation/retirement, drawer moves, inline spaces/rename/delete, sibling ordering, keyboard navigation, Brief readiness, desktop/iPad and permission guards',
  )
} catch (e) {
  for (let i = 0; i < contexts.length; i++) {
    const p = contexts[i].pages()[0]
    console.log(
      'Context',
      i,
      new URL(p.url()).pathname,
      (await p.locator('body').innerText()).slice(-3500),
    )
    await p.screenshot({
      path: `ops/.tmp/requirements-view-failure-${i}.png`,
      fullPage: true,
    })
  }
  throw e
} finally {
  await browser.close()
}
