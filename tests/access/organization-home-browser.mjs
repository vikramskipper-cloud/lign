// Uses a small synthetic studio on the isolated local stack.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { signInLocal } from './helpers/local-browser-auth.mjs'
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
  new URL(cfg.API_URL).hostname === '127.0.0.1' &&
    new URL(cfg.API_URL).port === '58321',
)
const api = createClient(cfg.API_URL, cfg.ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const ok = (r) => {
  assert.equal(r.error, null, r.error?.message)
  return r.data
}
ok(
  await api.auth.signInWithPassword({
    email: f.people.owner.email,
    password: f.password,
  }),
)
const service = createClient(cfg.API_URL, cfg.SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const stamp = Date.now()
const org = ok(await service.from('organizations')
  .insert({ name: 'Overview test studio', slug: `overview-test-${stamp}` })
  .select('id').single()).id
ok(await service.from('organization_members').insert({
  organization_id: org,
  user_id: f.people.owner.userId,
  role: 'owner',
  status: 'active',
  activated_at: new Date().toISOString(),
}))
const workspaces = []
for (const name of ['Architecture', 'Interiors']) {
  const workspace = ok(await api.rpc('create_workspace_team', {
    p_name: name,
    p_organization_id: org,
    p_lead_user_id: null,
    p_member_user_ids: [],
  }))
  workspaces.push(workspace)
  const lead = ok(await service.from('workspace_members').select('id')
    .eq('workspace_id', workspace).eq('user_id', f.people.owner.userId).single()).id
  for (const project of ['Northgate', 'Courtyard', 'Showroom']) {
    ok(await api.rpc('create_project_with_client', {
      p_workspace_id: workspace,
      p_name: `${name} ${project}`,
      p_lead_member_id: lead,
      p_client_emails: [],
    }))
  }
}
const expected = ok(await api.from('projects').select('id,name,updated_at')
  .in('workspace_id', workspaces)
  .order('updated_at', { ascending: false }).order('id').limit(5))
const hub = ok(await api.rpc('get_overview_hub', {
  p_organization_id: org,
  p_workspace_id: null,
  p_personal: false,
}))
const { chromium } = await import(
    process.env.PLAYWRIGHT_MODULE ?? 'playwright'
  ),
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH,
  }),
  errors = []
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  timezoneId: 'Asia/Kolkata',
})
await context.route('**/*', (r) =>
  new URL(r.request().url()).hostname.endsWith('supabase.co')
    ? r.abort('blockedbyclient')
    : r.continue(),
)
const page = await context.newPage()
page.setDefaultTimeout(45000)
page.on('pageerror', (e) => errors.push(e.message))
const base = 'http://127.0.0.1:5179',
  home = `${base}/org/${org}/overview`
try {
  await signInLocal(page, base, f.people.owner.email, f.password)
  await page.clock.setFixedTime(new Date(`${new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date())}T11:00:00+05:30`))
  await page.goto(home)
  await page.getByRole('heading', { name: /Good morning, / }).waitFor()
  await page.getByRole('tab', { name: /Needs you/ }).waitFor()
  await page
    .getByRole('region', { name: 'Recent projects', exact: true })
    .waitFor()
  assert.equal(await page.locator('.org-home input[type=search]').count(), 0)
  assert.equal(
    await page
      .getByRole('heading', { name: 'Workspaces', exact: true })
      .count(),
    0,
  )
  assert.equal(
    await page
      .getByRole('heading', { name: 'Recent project updates', exact: true })
      .count(),
    0,
  )
  assert.equal(await page.locator('.overview-metrics').count(), 0)
  assert.equal(await page.locator('.app-global-sidebar select').count(), 0)
  const nav = page.locator('.app-global-sidebar nav')
  assert.deepEqual(await nav.getByRole('link').allTextContents(), [
    'Overview',
    'Projects',
    `Messages${await nav
      .locator('.app-global-count')
      .textContent()
      .catch(() => '')}`,
    'Library',
    'People',
  ])
  await page.getByRole('button', { name: 'Switch workspace' }).getByText('All workspaces').waitFor()
  assert.equal(
    await page.getByRole('columnheader', { name: 'Next step' }).count(),
    0,
  )
  const links = await page
    .locator('.home-project-table tbody tr td:first-child a')
    .allTextContents()
  assert.deepEqual(
    links,
    expected.map((p) => p.name),
  )
  const active = page.getByRole('tab', { name: /Needs you/ })
  assert.equal(await active.getAttribute('aria-selected'), 'true')
  await active.focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(
    await page
      .getByRole('tab', { name: /Waiting on others/ })
      .getAttribute('aria-selected'),
    'true',
  )
  await page.keyboard.press('End')
  assert.equal(
    await page
      .getByRole('tab', { name: /Missing team/ })
      .getAttribute('aria-selected'),
    'true',
  )
  await page.keyboard.press('Home')
  await active.blur()
  await page.screenshot({ path: 'ops/.tmp/home-desktop.png', fullPage: true })
  const settings = await page
    .locator('.app-global-sidebar .app-settings-link')
    .boundingBox()
  assert(settings.y + settings.height > 940)
  await page.getByRole('button', { name: 'New project', exact: true }).click()
  await page.getByRole('dialog').waitFor()
  await page.getByLabel('Project name', { exact: false }).waitFor()
  await page.keyboard.press('Escape')
  const switcher = page.getByRole('button', { name: 'Switch workspace' })
  const guide = page.getByRole('dialog', { name: 'How workspaces work' })
  await switcher.click()
  await page.getByRole('menuitem', { name: 'Architecture', exact: true }).click()
  await page.getByRole('heading', { name: 'Architecture', exact: true }).waitFor()
  assert.equal(new URL(page.url()).pathname, new URL(home).pathname)
  assert.equal(new URL(page.url()).searchParams.get('workspace'), workspaces[0])
  await page.getByRole('region', { name: 'Recent projects', exact: true }).waitFor()
  const scopedProjects = await page.locator('.home-project-table tbody tr td:first-child a').allTextContents()
  assert.equal(scopedProjects.length, 3)
  assert(scopedProjects.every((name) => name.startsWith('Architecture ')))
  await page.getByRole('tab', { name: 'Needs you 3', exact: true }).waitFor()
  assert.deepEqual(await page.locator('.home-task-list li').count(), 3)
  assert.equal(await page.getByRole('columnheader', { name: 'Workspace' }).count(), 0)
  await page.reload()
  await page.getByRole('heading', { name: 'Architecture', exact: true }).waitFor()
  await page.getByRole('tab', { name: 'Needs you 3', exact: true }).waitFor()
  await page.getByRole('link', { name: 'View workspace projects' }).click()
  await page.waitForURL((url) =>
    url.pathname === '/projects' && url.searchParams.get('workspace') === workspaces[0],
  )
  await switcher.click()
  await page.getByRole('menuitem', { name: 'All workspaces', exact: true }).click()
  await page.waitForURL((url) => url.pathname === '/projects' && !url.searchParams.has('workspace'))
  await page.goto(home + '?workspace=' + workspaces[1])
  await page.getByRole('heading', { name: 'Interiors', exact: true }).waitFor()
  await switcher.click()
  await page.getByRole('menuitem', { name: 'All workspaces', exact: true }).click()
  await page.getByRole('heading', { name: /Good morning, / }).waitFor()
  assert.equal(new URL(page.url()).pathname, new URL(home).pathname)
  assert.equal(new URL(page.url()).searchParams.get('workspace'), null)

  await switcher.click()
  await page.getByRole('menuitem', { name: 'How workspaces work' }).click()
  await guide.getByText('When to add one').waitFor()
  await page.keyboard.press('Escape')
  await guide.waitFor({ state: 'hidden' })
  await switcher.evaluate((button) => {
    if (document.activeElement !== button) throw new Error('Workspace switcher did not regain focus')
  })
  await switcher.click()
  await page.getByRole('menuitem', { name: 'How workspaces work' }).click()
  await guide.getByRole('button', { name: 'View all projects' }).click()
  await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Switch workspace' }).click()
  await page.getByRole('menuitem', { name: 'Architecture' }).click()
  await page.waitForURL((url) => url.searchParams.get('workspace') === workspaces[0])
  await page.getByRole('link', { name: 'Overview', exact: true }).click()
  await page.waitForURL((url) => url.pathname === '/overview')
  assert.equal(new URL(page.url()).searchParams.get('workspace'), null)
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.getByRole('heading', { name: /Good morning, / }).waitFor()
  await page
    .getByRole('region', { name: 'Recent projects', exact: true })
    .waitFor()
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  )
  await page.screenshot({ path: 'ops/.tmp/home-ipad.png', fullPage: true })
  await page
    .getByRole('button', { name: 'Open navigation', exact: true })
    .click()
  await page
    .getByRole('dialog', { name: 'Navigation', exact: true })
    .getByRole('link', { name: 'Settings', exact: true })
    .waitFor()
  await page.keyboard.press('Escape')
  await page
    .getByRole('dialog', { name: 'Navigation', exact: true })
    .waitFor({ state: 'hidden' })
  // Empty queues use the specified copy and retain keyboard-accessible tabs.
  await page.route('**/rest/v1/rpc/get_overview_hub', (r) =>
    r.fulfill({ json: { ...hub, projects: [], library: [] } }),
  )
  await page.reload()
  await page.getByText("You're all caught up.", { exact: true }).waitFor()
  await page.getByRole('tab', { name: /Waiting on others/ }).click()
  await page
    .getByText('Nothing is waiting on approvers.', { exact: true })
    .waitFor()
  await page.getByRole('tab', { name: /Missing team/ }).click()
  await page
    .getByText('Every project has its team and reviewers.', { exact: true })
    .waitFor()
  assert.deepEqual(errors, [])
  assert.equal(await page.getByRole('alert').count(), 0)

  // The project links stay available when the separate attention request fails.
  await page.route('**/rest/v1/rpc/get_overview_hub', (r) =>
    r.fulfill({ status: 503, json: { message: 'Queue unavailable' } }),
  )
  await page.reload()
  await page.getByRole('alert').filter({ hasText: "Could not load what's next." }).waitFor()
  assert.deepEqual(
    await page.locator('.home-project-table tbody tr td:first-child a').allTextContents(),
    expected.map((p) => p.name),
  )
  assert.equal(await page.locator('.home-count').count(), 0)

  await switcher.click()
  await page.getByRole('menuitem', { name: 'New workspace', exact: true }).click()
  const create = page.getByRole('dialog', { name: 'New workspace', exact: true })
  await create.getByLabel('Workspace name').fill('Furniture')
  await create.getByRole('button', { name: 'Create workspace' }).click()
  await page.waitForURL((url) =>
    url.pathname === '/projects' && Boolean(url.searchParams.get('workspace')),
  )
  const workspace = new URL(page.url()).searchParams.get('workspace')
  assert.equal(
    ok(await api.from('workspaces').select('name').eq('id', workspace).single()).name,
    'Furniture',
  )
  await switcher.getByText('Furniture', { exact: true }).waitFor()
  await page.getByText('No active projects.', { exact: true }).waitFor()
  await switcher.click()
  await page.getByRole('menuitem', { name: 'Furniture', exact: true }).waitFor()
  console.log(
    'PASS real-data home, recent-five ordering, navigation, keyboard tabs, creation handoff, workspace filter, empty states, iPad overflow, independent queue failure, workspace-scoped Overview, workspace help and creation',
  )
} catch (e) {
  console.log((await page.locator('body').innerText()).slice(-4500))
  await page.screenshot({ path: 'ops/.tmp/home-failure.png', fullPage: true })
  throw e
} finally {
  await browser.close()
}
