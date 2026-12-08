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
const closedName = 'Interiors Showroom'
ok(await service.from('projects').update({ status: 'closed' })
  .eq('workspace_id', workspaces[1]).eq('name', closedName))
const expected = ok(await api.from('projects').select('id,name,updated_at')
  .in('workspace_id', workspaces).in('status', ['draft', 'active'])
  .order('updated_at', { ascending: false }).order('id'))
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
// Exercise the initial Overview states with independent responses.
async function checkOverviewLoading() {
  const hubRoute = '**/rest/v1/rpc/get_overview_hub'
  const portfolioRoute = '**/rest/v1/rpc/list_studio_projects'
  const projectsPlaceholder = page.locator('.overview-skeleton-table')
  const queuePlaceholder = page.locator('.overview-skeleton-queue')
  const activityPlaceholder = page.locator('.studio-activity[aria-hidden="true"]')
  const main = page.getByRole('main')
  const newProject = page.getByRole('button', { name: 'New project', exact: true })
  let releaseHub, releaseProjects
  let pendingHub = new Promise((resolve) => { releaseHub = resolve })
  const pendingProjects = new Promise((resolve) => { releaseProjects = resolve })
  let hubRequests = 0
  async function waitForHubRequest(previous) {
    for (let i = 0; i < 50 && hubRequests <= previous; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    assert(hubRequests > previous, 'Expected a new Overview request')
  }
  await page.route(hubRoute, async (route) => {
    hubRequests += 1
    await pendingHub
    await route.fulfill({ json: hub }).catch(() => {})
  })
  await page.route(portfolioRoute, async (route) => {
    await pendingProjects
    await route.fallback()
  })
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const heading = document.querySelector('.studio-overview .home-heading')
      if (heading && !window.overviewMountedAt) window.overviewMountedAt = performance.now()
      const visible = Boolean(document.querySelector('.overview-skeleton-table'))
      if (visible && !window.projectSkeletonShownAt) window.projectSkeletonShownAt = performance.now()
      if (!visible && window.projectSkeletonShownAt && !window.projectSkeletonHiddenAt) {
        window.projectSkeletonHiddenAt = performance.now()
      }
    })
    observer.observe(document, { childList: true, subtree: true })
  })
  try {
    await page.goto(home)
    await page.getByRole('heading', { name: /Good morning, / }).waitFor()
    await projectsPlaceholder.waitFor()
    assert(await page.evaluate(() => window.projectSkeletonShownAt - window.overviewMountedAt >= 195))
    await queuePlaceholder.waitFor()
    await activityPlaceholder.waitFor()
    assert.equal(await main.getAttribute('aria-busy'), 'true')
    assert.equal(await page.getByRole('status').filter({ hasText: 'Loading overview…' }).count(), 1)
    await page.waitForFunction(() => !document.querySelector('.home-heading button')?.disabled)
    assert(await newProject.isEnabled())
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.equal(await queuePlaceholder.locator('.lign-skeleton').first().evaluate((node) => getComputedStyle(node).animationName), 'none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    releaseProjects()
    await main.getByRole('table').waitFor()
    assert(await queuePlaceholder.isVisible())
    assert(await page.evaluate(() => window.projectSkeletonHiddenAt - window.projectSkeletonShownAt >= 295))
    await page.getByText('Still loading…', { exact: true }).waitFor()
    const originalRequest = hubRequests
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await waitForHubRequest(originalRequest)
    releaseHub()
    await page.getByRole('tab', { name: /Needs you/ }).waitFor()
    await page.locator('main:not([aria-busy="true"])').waitFor()
    assert.equal(await page.locator('.studio-overview .lign-skeleton').count(), 0)

    const previousRequests = hubRequests
    pendingHub = new Promise((resolve) => { releaseHub = resolve })
    await page.clock.fastForward(31_000)
    await waitForHubRequest(previousRequests)
    await page.getByRole('tab', { name: /Needs you/ }).waitFor()
    assert.equal(await main.getAttribute('aria-busy'), null)
    assert.equal(await page.locator('.studio-overview .lign-skeleton').count(), 0)
    releaseHub()

    pendingHub = new Promise((resolve) => { releaseHub = resolve })
    await page.goto(home + '?workspace=' + workspaces[0])
    await page.getByRole('heading', { name: 'Architecture', exact: true }).waitFor()
    await activityPlaceholder.waitFor()
    await main.getByRole('table').waitFor()
    assert.equal(await main.getByRole('columnheader', { name: 'Workspace' }).count(), 0)
    await page.getByRole('region', { name: 'Workspace', exact: true }).waitFor()
    releaseHub()
    await page.getByRole('tab', { name: /Needs you/ }).waitFor()
    await page.locator('main:not([aria-busy="true"])').waitFor()

    // A failed portfolio leaves What's next and activity usable.
    await page.unroute(portfolioRoute)
    let failPortfolio = true
    await page.route(portfolioRoute, (route) => failPortfolio
      ? route.fulfill({ status: 403, json: { message: 'Projects unavailable' } })
      : route.fallback())
    await page.goto(home)
    const portfolioError = page.getByRole('alert').filter({ hasText: "Couldn't load projects." })
    await portfolioError.waitFor()
    await page.getByRole('tab', { name: /Needs you/ }).waitFor()
    await page.getByRole('heading', { name: 'Recent activity' }).waitFor()
    failPortfolio = false
    await portfolioError.locator('..').getByRole('button', { name: 'Retry' }).click()
    await main.getByRole('table').waitFor()
    await page.locator('main:not([aria-busy="true"])').waitFor()
  } finally {
    releaseHub()
    releaseProjects()
    await page.unroute(hubRoute)
    await page.unroute(portfolioRoute)
  }
}

try {
  await signInLocal(page, base, f.people.owner.email, f.password)
  await page.clock.install({ time: new Date(`${new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date())}T11:00:00+05:30`) })
  await checkOverviewLoading()
  await page.goto(home)
  await page.getByRole('heading', { name: /Good morning, / }).waitFor()
  await page.getByRole('tab', { name: /Needs you/ }).waitFor()
  await page
    .getByRole('region', { name: 'In progress projects table', exact: true })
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
  assert.equal(await page.getByRole('tablist', { name: 'What needs attention' }).getByRole('tab').count(), 1)
  const projectTabs = page.getByRole('tablist', { name: 'Project status' })
  const inProgress = projectTabs.getByRole('tab', { name: 'In progress 5', exact: true })
  const completed = projectTabs.getByRole('tab', { name: 'Completed 1', exact: true })
  assert.equal(await inProgress.getAttribute('aria-selected'), 'true')
  assert.equal(await page.getByRole('link', { name: closedName }).count(), 0)
  await inProgress.focus()
  await page.keyboard.press('ArrowRight')
  await page.getByRole('link', { name: closedName }).waitFor()
  assert.equal(await completed.getAttribute('aria-selected'), 'true')
  const selectedProjectsLink = page.getByRole('link', { name: 'All projects', exact: true })
  assert.equal(new URL(await selectedProjectsLink.getAttribute('href'), base).searchParams.get('status'), 'closed')
  await page.reload()
  await page.getByRole('link', { name: closedName }).waitFor()
  assert.equal(await completed.getAttribute('aria-selected'), 'true')
  await inProgress.click()
  await page.getByRole('link', { name: closedName }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'See all', exact: true }).click()
  const activity = page.getByRole('dialog', { name: 'Recent activity' })
  await activity.waitFor()
  assert((await activity.getByRole('listitem').count()) > 5)
  await page.keyboard.press('Escape')
  await activity.waitFor({ state: 'hidden' })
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
  const architectureChoice = page.getByRole('menuitem', { name: 'Architecture', exact: true })
  await architectureChoice.getByText('3 projects', { exact: true }).waitFor()
  assert.equal(await page.getByRole('textbox', { name: 'Search workspaces' }).count(), 0)
  await architectureChoice.click()
  await page.getByRole('heading', { name: 'Architecture', exact: true }).waitFor()
  await page.getByText('3 projects in progress', { exact: false }).waitFor()
  const workspaceCard = page.getByRole('region', { name: 'Workspace', exact: true })
  await workspaceCard.getByRole('list', { name: '1 workspace member' }).waitFor()
  assert.equal(new URL(await workspaceCard.getByRole('link', { name: 'Settings' }).getAttribute('href'), base).searchParams.get('workspace'), workspaces[0])
  await page.getByRole('button', { name: 'New project in Architecture', exact: true }).click()
  const scopedCreate = page.getByRole('dialog', { name: 'New project' })
  await scopedCreate.getByLabel('Project name').waitFor()
  const newProjectWorkspace = scopedCreate.getByRole('combobox', { name: 'Workspace', exact: true })
  assert.equal(await newProjectWorkspace.inputValue(), workspaces[0])
  assert.equal(await newProjectWorkspace.getByRole('option').count(), 1)
  await page.keyboard.press('Escape')
  await scopedCreate.waitFor({ state: 'hidden' })
  assert.equal(new URL(page.url()).pathname, new URL(home).pathname)
  assert.equal(new URL(page.url()).searchParams.get('workspace'), workspaces[0])
  await page.getByRole('region', { name: 'In progress projects table', exact: true }).waitFor()
  const scopedProjects = await page.locator('.home-project-table tbody tr td:first-child a').allTextContents()
  assert.equal(scopedProjects.length, 3)
  assert(scopedProjects.every((name) => name.startsWith('Architecture ')))
  await page.getByRole('tab', { name: 'Needs you 3', exact: true }).waitFor()
  assert.deepEqual(await page.locator('.home-task-list li').count(), 3)
  assert.equal(await page.getByRole('columnheader', { name: 'Workspace' }).count(), 0)
  await page.reload()
  await page.getByRole('heading', { name: 'Architecture', exact: true }).waitFor()
  await page.getByRole('tab', { name: 'Needs you 3', exact: true }).waitFor()
  await page.getByRole('link', { name: 'All projects' }).click()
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
  const guideCreate = guide.getByRole('button', { name: 'New workspace', exact: true })
  assert(await guideCreate.evaluate((button) => document.activeElement === button))
  assert.equal(await guide.evaluate((dialog) => getComputedStyle(dialog).outlineStyle), 'none')
  await page.keyboard.press('Escape')
  await guide.waitFor({ state: 'hidden' })
  await switcher.and(page.locator(':focus')).waitFor()
  await switcher.click()
  await page.getByRole('menuitem', { name: 'How workspaces work' }).click()
  await guideCreate.click()
  const guidedCreate = page.getByRole('dialog', { name: 'New workspace', exact: true })
  const guidedName = guidedCreate.getByLabel('Workspace name')
  await guidedName.waitFor()
  assert(await guidedName.evaluate((input) => document.activeElement === input))
  assert.equal(await guidedCreate.evaluate((dialog) => getComputedStyle(dialog).outlineStyle), 'none')
  assert.equal(await guidedCreate.getByRole('combobox', { name: 'Workspace lead' }).getByRole('option').first().textContent(), 'Studio owner (you)')
  const disabledCreate = guidedCreate.getByRole('button', { name: 'Create workspace' })
  assert(await disabledCreate.isDisabled())
  assert.equal(await disabledCreate.evaluate((button) => getComputedStyle(button).backgroundColor), 'rgb(229, 227, 223)')
  await guidedCreate.getByRole('button', { name: 'Cancel' }).click()
  await guidedCreate.waitFor({ state: 'hidden' })
  await page.getByRole('link', { name: 'All projects', exact: true }).click()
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
    .getByRole('region', { name: 'In progress projects table', exact: true })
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
  const rpc = '**/rest/v1/rpc/get_overview_hub'
  const sampledProject = hub.projects.find((project) => project.summary.actions.length)
  const source = sampledProject.summary.actions[0]
  const mockQueues = (extra) => ({
    ...hub,
    projects: [{ ...sampledProject, summary: { ...sampledProject.summary, actions: extra } }],
  })
  const client = { ...source, id: 'client-brief', canAct: false, audience: 'client' }
  const team = { ...source, id: 'team-brief', canAct: false, audience: 'team' }
  await page.route(rpc, (r) => r.fulfill({ json: mockQueues([source, client, team]) }))
  await page.reload()
  const needs = page.getByRole('tab', { name: 'Needs you 1', exact: true })
  await needs.waitFor()
  await needs.focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.getByRole('tab', { name: 'Waiting on client 1' }).getAttribute('aria-selected'), 'true')
  await page.keyboard.press('End')
  assert.equal(await page.getByRole('tab', { name: 'Waiting on team 1' }).getAttribute('aria-selected'), 'true')
  assert.equal(await page.getByRole('tab', { name: /Missing team/ }).count(), 0)
  await page.route(rpc, (r) => r.fulfill({ json: mockQueues([
    client, team, { ...source, id: 'approval-test', kind: 'approval', canAct: false, audience: 'client' },
  ]) }))
  await page.reload()
  const waiting = page.getByRole('tab', { name: 'Waiting on others 3' })
  await waiting.waitFor()
  assert.equal(await waiting.getAttribute('aria-selected'), 'true')

  await page.route(rpc, (r) => r.fulfill({ json: { ...hub, projects: [], library: [] } }))
  await page.reload()
  await page.getByText("You're all caught up. Nothing is waiting on you or anyone else.", { exact: true }).waitFor()
  assert.equal(await page.getByRole('heading', { name: "What's next" }).count(), 0)
  assert.equal(await page.getByRole('tablist', { name: 'What needs attention' }).count(), 0)
  assert.deepEqual(errors, [])
  assert.equal(await page.getByRole('alert').count(), 0)

  // The project links stay available when the separate attention request fails.
  await page.route('**/rest/v1/rpc/get_overview_hub', (r) =>
    r.fulfill({ status: 503, json: { message: 'Queue unavailable' } }),
  )
  await page.reload()
  await page.getByRole('alert').filter({ hasText: "Couldn't load what's next." }).waitFor()
  assert.deepEqual(
    await page.locator('.home-project-table tbody tr td:first-child a').allTextContents(),
    expected.map((p) => p.name),
  )
  assert.equal(await page.locator('.home-count').count(), 0)

  const projectsRpc = '**/rest/v1/rpc/list_studio_projects'
  const detailsRpc = '**/rest/v1/rpc/get_studio_project_list_details'
  const completionTimestamp = '2026-12-06T06:26:42.265435+00:00'
  const closedId = hub.projects.find((project) => project.name === closedName).id
  const completedRows = Array.from({ length: 7 }, (_, index) => ({
    id: index === 0 ? closedId : crypto.randomUUID(),
    name: index === 0 ? closedName : 'Completed project ' + (index + 1),
    workspace_id: workspaces[1], workspace_name: 'Interiors', status: 'closed',
    updated_at: index === 0 ? completionTimestamp : `2026-12-0${7 - index}T05:00:00Z`,
  }))
  await page.route(projectsRpc, (r) => {
    const isClosed = r.request().postDataJSON().p_status === 'closed'
    return r.fulfill({ json: {
      rows: isClosed ? completedRows : [], workspaces: [],
      counts: { active: 0, on_hold: 0, closed: 7, all: 7, archived: 0 },
      total: isClosed ? 7 : 0, pages: 1, page: 1,
    } })
  })
  await page.route(detailsRpc, (r) => r.fulfill({ json: {
    [closedId]: { phase: 'Delivered', lead: 'Studio owner', actions: [] },
  } }))
  const activityEvents = [
    { id: 'update-one', eventType: 'project.updated', subject: 'Arrival and welcome desk', at: '2026-12-06T10:00:00Z' },
    { id: 'update-two', eventType: 'project.updated', subject: 'Arrival and welcome desk', at: '2026-12-06T09:00:00Z' },
    { id: 'revision', eventType: 'project.updated', subject: 'v3', at: '2026-12-06T08:00:00Z' },
    { id: 'sign-off', eventType: 'approval.sent', subject: 'North Gate V3 design sign-off', at: '2026-12-06T07:00:00Z' },
  ].map((event) => ({ ...event, actor: 'Studio owner' }))
  await page.route(rpc, (r) => r.fulfill({ json: {
    ...hub,
    library: [],
    projects: [{
      ...sampledProject,
      summary: {
        ...sampledProject.summary,
        actions: [],
        activity: activityEvents,
        shared: [{ name: 'Arrival and welcome desk', revision: 3 }],
      },
    }],
  } }))
  await page.reload()
  const overviewProjects = page.getByRole('region', { name: 'Projects', exact: true })
  const emptyCard = overviewProjects.getByText('No projects in progress.', { exact: true })
  // The previous All-workspaces choice remains selected even if it is now empty.
  await emptyCard.waitFor()
  assert.equal(await overviewProjects.getByRole('table').count(), 0)
  assert.equal(await overviewProjects.getByRole('button').count(), 0)
  await page.evaluate(() => {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith('lign.overview.projects.')) sessionStorage.removeItem(key)
    }
  })
  await page.reload()
  const finishedTable = overviewProjects.getByRole('table')
  const deliveredRow = finishedTable.getByRole('row', { name: new RegExp(closedName) })
  await deliveredRow.getByText('Delivered', { exact: true }).waitFor()
  assert.equal(await overviewProjects.getByRole('tab', { name: 'Completed 7' }).getAttribute('aria-selected'), 'true')
  assert.deepEqual(await finishedTable.locator('tbody tr td:first-child a').allTextContents(),
    completedRows.slice(0, 5).map((row) => row.name))
  assert.equal(await deliveredRow.locator('time').getAttribute('datetime'), completionTimestamp)
  await deliveredRow.getByText('Studio owner', { exact: true }).waitFor()
  assert.equal(new URL(await overviewProjects.getByRole('link', { name: 'View all completed' }).getAttribute('href'), base).searchParams.get('status'), 'closed')
  assert.equal(await page.getByRole('heading', { name: 'Recently completed' }).count(), 0)
  const activityFeed = page.getByRole('region', { name: 'Recent activity', exact: true })
  await activityFeed.getByText('· 2×', { exact: true }).waitFor()
  assert.equal(await activityFeed.getByRole('listitem').count(), 3)
  const namedDesignUpdate = activityFeed.getByRole('listitem').filter({ hasText: 'updated design Arrival and welcome desk' })
  assert.equal(await namedDesignUpdate.getByText('Arrival and welcome desk', { exact: true }).evaluate((node) => node.tagName), 'STRONG')
  assert.equal(await activityFeed.locator('.studio-activity-avatar').first().textContent(),
    await page.getByRole('button', { name: 'Account menu' }).textContent())
  await page.screenshot({ path: 'ops/.tmp/home-completed-only.png', fullPage: true })
  await page.unroute(detailsRpc)
  await page.route(projectsRpc, (r) => r.fulfill({
    json: {
      rows: [], workspaces: [], counts: { active: 0, on_hold: 0, closed: 0, all: 0, archived: 0 },
      total: 0, pages: 1, page: 1,
    },
  }))
  await page.route(rpc, (r) => r.fulfill({ json: { ...hub, projects: [], library: [] } }))
  await page.reload()
  await page.getByText('No projects yet. Start one to get things moving.', { exact: true }).waitFor()
  assert.equal(await page.getByRole('table').count(), 0)
  assert.equal(await page.getByRole('heading', { name: 'Recent activity' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'New project', exact: true }).count(), 1)
  await page.getByRole('link', { name: 'Invite people', exact: true }).click()
  const invite = page.getByRole('dialog', { name: 'Invite people' })
  await invite.waitFor()
  await page.keyboard.press('Escape')
  await invite.waitFor({ state: 'hidden' })
  await page.unroute(projectsRpc)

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

  await page.unroute(rpc)
  const furnitureHome = `${home}?workspace=${workspace}`
  await page.goto(furnitureHome)
  await page.getByText('A new workspace. Three steps and your first project is moving.').waitFor()
  const setup = page.getByRole('region', { name: 'Set up this workspace.' })
  assert.equal(await setup.getByRole('listitem').count(), 3)
  assert.equal(await setup.getByRole('button', { name: 'After your first project' }).isDisabled(), true)
  assert.equal(await page.getByRole('tablist', { name: 'Project status' }).count(), 0)
  assert.equal(await page.getByRole('heading', { name: 'Recent activity' }).count(), 0)
  await page.screenshot({ path: 'ops/.tmp/home-workspace-setup.png', fullPage: true })
  await setup.getByRole('button', { name: 'Invite team' }).click()
  await invite.getByRole('combobox', { name: 'Workspace', exact: true }).waitFor()
  assert.equal(await invite.getByRole('combobox', { name: 'Workspace', exact: true }).inputValue(), workspace)
  assert.equal(await invite.getByRole('radio', { name: 'Client / external' }).isDisabled(), true)
  await page.keyboard.press('Escape')
  await invite.waitFor({ state: 'hidden' })

  const lead = ok(await api.from('workspace_members').select('id')
    .eq('workspace_id', workspace).eq('user_id', f.people.owner.userId).single()).id
  const result = ok(await api.rpc('create_project_with_client', {
    p_workspace_id: workspace, p_name: 'Chair concept', p_lead_member_id: lead, p_client_emails: [],
  }))
  const projectId = result[0].out_project_id
  await page.reload()
  await setup.getByText('Done', { exact: true }).waitFor()
  await setup.getByRole('button', { name: 'Invite client' }).click()
  await invite.getByRole('radio', { name: 'Client / external' }).waitFor()
  assert.equal(await invite.getByRole('radio', { name: 'Client / external' }).isChecked(), true)
  assert.equal(await invite.getByRole('combobox', { name: 'Project', exact: true }).getByRole('option', { name: 'Chair concept', exact: true }).count(), 1)
  await page.keyboard.press('Escape')
  await invite.waitFor({ state: 'hidden' })

  ok(await api.rpc('invite_workspace_member', {
    p_workspace_id: workspace, p_email: `furniture-team-${stamp}@example.com`, p_role: 'member', p_expires_in_days: 14,
  }))
  ok(await api.rpc('invite_project_participant', {
    p_workspace_id: workspace, p_project_id: projectId, p_email: `furniture-client-${stamp}@example.com`,
    p_role: 'approver',
  }))
  await page.reload()
  await page.getByRole('link', { name: 'Chair concept', exact: true }).waitFor()
  await page.getByRole('list', { name: '1 workspace member' }).waitFor()
  assert.equal(await setup.count(), 0)

  ok(await service.from('projects').update({ status: 'closed' }).eq('id', projectId))
  await page.reload()
  await page.getByText("You're all caught up in Furniture.", { exact: true }).waitFor()
  await page.getByRole('link', { name: 'Chair concept', exact: true }).waitFor()
  assert.equal(await projectTabs.getByRole('tab', { name: 'Completed 1' }).getAttribute('aria-selected'), 'true')
  assert.equal(await page.getByRole('columnheader', { name: 'Workspace' }).count(), 0)
  const scopedFilters = new URL(await selectedProjectsLink.getAttribute('href'), base).searchParams
  assert.equal(scopedFilters.get('status'), 'closed')
  assert.equal(scopedFilters.get('workspace'), workspace)
  await projectTabs.getByRole('tab', { name: 'In progress 0' }).click()
  await page.getByText('No projects in progress.', { exact: true }).waitFor()
  assert.equal(await page.getByRole('table').count(), 0)
  await projectTabs.getByRole('tab', { name: 'Completed 1' }).click()
  await page.getByRole('link', { name: 'Chair concept', exact: true }).click()
  await page.getByRole('button', { name: 'Project actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Reopen project', exact: true }).click()
  const reopen = page.getByRole('dialog', { name: 'Reopen this project?' })
  const reopenButton = reopen.getByRole('button', { name: 'Reopen project', exact: true })
  assert(await reopenButton.isDisabled())
  await reopen.getByLabel('Why are you reopening this project?').fill('Client requested a dimension change')
  await reopenButton.click()
  await page.locator('.project-status').getByText('Active', { exact: true }).waitFor()
  assert.deepEqual(ok(await service.from('activity_events')
    .select('event_type,actor_profile_id,payload')
    .eq('project_id', projectId).eq('event_type', 'project.reopened').single()), {
    event_type: 'project.reopened',
    actor_profile_id: f.people.owner.userId,
    payload: { reason: 'Client requested a dimension change' },
  })
  await page.goto(furnitureHome)
  await projectTabs.getByRole('tab', { name: 'In progress 1' }).click()
  await page.getByRole('link', { name: 'Chair concept', exact: true }).waitFor()
  await page.getByText('Studio owner reopened project Chair concept', { exact: true }).waitFor()
  assert(!/sh:[a-f0-9-]+/i.test(await page.locator('.studio-activity-list').innerText()))
  for (let index = 1; index <= 6; index += 1) {
    ok(await api.rpc('create_workspace_team', {
      p_name: 'Searchable workspace ' + index, p_organization_id: org,
      p_lead_user_id: null, p_member_user_ids: [],
    }))
  }
  ok(await service.from('organization_members').insert(
    ['manager', 'leadA', 'leadB', 'senior', 'junior', 'reserve'].map((role) => ({
      organization_id: org, user_id: f.people[role].userId, role: 'member', status: 'active',
      activated_at: new Date().toISOString(),
    })),
  ))
  await page.reload()
  await switcher.click()
  const workspaceSearch = page.getByRole('textbox', { name: 'Search workspaces' })
  await workspaceSearch.waitFor()
  await workspaceSearch.fill('searchable workspace 6')
  assert.equal(await page.getByRole('menuitem', { name: 'Searchable workspace 1', exact: true }).count(), 0)
  await workspaceSearch.press('ArrowDown')
  const resultRow = page.getByRole('menuitem', { name: 'Searchable workspace 6', exact: true })
  assert(await resultRow.evaluate((row) => document.activeElement === row))
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: 'Searchable workspace 6', exact: true }).waitFor()
  await switcher.click()
  assert.equal(await workspaceSearch.inputValue(), '')
  await page.getByRole('menuitem', { name: 'New workspace', exact: true }).click()
  const roster = page.getByRole('dialog', { name: 'New workspace' })
  await roster.getByRole('searchbox', { name: 'Search workspace team' }).waitFor()
  const lockedLead = roster.getByRole('checkbox', { name: 'Studio owner (you)', exact: true })
  assert(await lockedLead.isChecked())
  assert(await lockedLead.isDisabled())
  await roster.getByRole('button', { name: 'Select all', exact: true }).click()
  await roster.getByText('7 selected', { exact: true }).waitFor()
  const alternate = roster.getByRole('combobox', { name: 'Workspace lead' }).getByRole('option').nth(1)
  const alternateName = await alternate.textContent()
  await roster.getByRole('combobox', { name: 'Workspace lead' }).selectOption({ index: 1 })
  const alternateLead = roster.getByRole('checkbox', { name: alternateName, exact: true })
  assert(await alternateLead.isChecked())
  assert(await alternateLead.isDisabled())
  await page.screenshot({ path: 'ops/.tmp/workspace-create-polish.png', fullPage: true })
  assert.deepEqual(errors, [])
  console.log(
    'PASS real-data home, project ordering, status segments and session selection, activity, keyboard tabs, first-run invite, empty states, iPad overflow, independent queue failure, completed-only Overview, grouped activity, workspace setup, scoped invitations, closed and reopened workspace projects, workspace counts, search, guide focus and team selection',
  )
} catch (e) {
  console.log((await page.locator('body').innerText()).slice(-4500))
  await page.screenshot({ path: 'ops/.tmp/home-failure.png', fullPage: true })
  throw e
} finally {
  await browser.close()
}
