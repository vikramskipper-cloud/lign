// Read-only against local fixtures; no production calls or data writes.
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
const org = ok(
  await api
    .from('workspaces')
    .select('organization_id')
    .eq('id', f.wsA)
    .single(),
).organization_id
const updates = ok(
  await api
    .from('projects')
    .select('id,updated_at,workspace:workspaces!inner(organization_id)')
    .eq('workspace.organization_id', org)
    .is('archived_at', null)
    .neq('status', 'archived')
    .order('updated_at', { ascending: false }),
)
const hub = ok(
  await api.rpc('get_overview_hub', {
    p_organization_id: org,
    p_workspace_id: null,
    p_personal: false,
  }),
)
const byId = new Map(updates.map((p) => [p.id, p.updated_at])),
  expected = hub.projects
    .filter((p) => byId.has(p.id))
    .sort((a, b) => byId.get(b.id).localeCompare(byId.get(a.id)))
    .slice(0, 5)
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
  await page.clock.setFixedTime(new Date('2026-12-02T03:30:00Z'))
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
    `Inbox${await nav
      .locator('.app-global-count')
      .textContent()
      .catch(() => '')}`,
    'Library',
    'People',
  ])
  await page
    .locator('header')
    .first()
    .getByRole('button', { name: 'Organisation switcher', exact: true })
    .waitFor()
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
  await page.screenshot({ path: 'ops/.tmp/home-desktop.png', fullPage: true })
  const settings = await page
    .locator('.app-global-sidebar .app-settings-link')
    .boundingBox()
  assert(settings.y + settings.height > 940)
  await page.getByRole('button', { name: 'New project', exact: true }).click()
  await page.getByRole('dialog').waitFor()
  if (
    await page.getByRole('combobox', { name: 'Project workspace' }).isVisible()
  ) {
    await page
      .getByRole('combobox', { name: 'Project workspace' })
      .selectOption({ index: 1 })
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
  }
  await page.getByLabel('Project name', { exact: false }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: 'All projects', exact: true }).click()
  await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor()
  await page.getByLabel('Workspace', { exact: true }).selectOption(f.wsA)
  assert.equal(new URL(page.url()).searchParams.get('workspace'), f.wsA)
  await page.goto(`${base}/settings/workspaces?org=${org}`)
  await page.getByRole('button', { name: 'New workspace', exact: true }).click()
  await page
    .getByRole('dialog')
    .getByRole('heading', { name: 'New workspace', exact: true })
    .waitFor()
  await page.keyboard.press('Escape')
  await page.goto(home)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('heading', { name: /Good morning, / }).waitFor()
  await page
    .getByRole('region', { name: 'Recent projects', exact: true })
    .waitFor()
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  )
  await page.screenshot({ path: 'ops/.tmp/home-mobile.png', fullPage: true })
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
  console.log(
    'PASS real-data home, recent-five ordering, navigation, keyboard tabs, creation handoff, workspace filter, empty states and mobile drawer/overflow',
  )
} catch (e) {
  console.log((await page.locator('body').innerText()).slice(-4500))
  await page.screenshot({ path: 'ops/.tmp/home-failure.png', fullPage: true })
  throw e
} finally {
  await browser.close()
}
