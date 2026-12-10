// Desktop/iPad, real local APIs; fixtures are isolated and hosted Supabase is blocked.
import assert from 'node:assert/strict'
import { owner, org, first, f, service, ok } from './workspace-settings.mjs'
import { signInLocal } from './helpers/local-browser-auth.mjs'
const second = ok(
  await owner.rpc('create_workspace_team', {
    p_name: 'Design team',
    p_organization_id: org,
    p_lead_user_id: null,
    p_member_user_ids: [],
  }),
)
for (const person of [f.people.senior, f.people.junior, f.people.reserve]) {
  ok(
    await service.from('organization_members').insert({
      organization_id: org,
      user_id: person.userId,
      role: 'member',
      status: 'active',
      activated_at: new Date().toISOString(),
    }),
  )
  ok(
    await owner.rpc('assign_workspace_architect', {
      p_workspace_id: first,
      p_user_id: person.userId,
      p_role: 'member',
    }),
  )
}
const member = ok(
  await service
    .from('workspace_members')
    .select('id')
    .eq('workspace_id', first)
    .eq('user_id', f.people.owner.userId)
    .single(),
).id
async function project(name, workspace = first, status = 'draft') {
  const lead =
    workspace === first
      ? member
      : ok(
          await service
            .from('workspace_members')
            .select('id')
            .eq('workspace_id', workspace)
            .eq('user_id', f.people.owner.userId)
            .single(),
        ).id
  const id = ok(
    await owner.rpc('create_project_with_client', {
      p_workspace_id: workspace,
      p_name: name,
      p_lead_member_id: lead,
      p_client_emails: [],
    }),
  )[0].out_project_id
  if (status !== 'draft')
    ok(await service.from('projects').update({ status }).eq('id', id))
  return id
}
const active = await project('Courtyard House'),
  held = await project('Studio Refurbishment', second, 'on_hold'),
  closed = await project('Completed Furniture', first, 'closed')
for (const person of [f.people.senior, f.people.junior, f.people.reserve]) {
  const id = ok(
    await service
      .from('workspace_members')
      .select('id')
      .eq('workspace_id', first)
      .eq('user_id', person.userId)
      .single(),
  ).id
  ok(
    await owner.rpc('add_project_participant', {
      p_project_id: active,
      p_workspace_member_id: id,
      p_stakeholder_id: null,
      p_role: 'contributor',
    }),
  )
}
const { chromium } = await import(
    process.env.PLAYWRIGHT_MODULE ?? 'playwright'
  ),
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH,
  }),
  contexts = [],
  errors = []
async function login(person) {
  const c = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  })
  contexts.push(c)
  await c.route('**/*', (r) =>
    new URL(r.request().url()).hostname.endsWith('supabase.co')
      ? r.abort('blockedbyclient')
      : r.continue(),
  )
  const p = await c.newPage()
  p.setDefaultTimeout(45000)
  p.on('pageerror', (e) => errors.push(e.message))
  await signInLocal(p, 'http://127.0.0.1:5179', person.email, f.password)
  return p
}
async function switchWorkspace(page, name, expectedId) {
  const trigger = page.getByRole('banner').getByRole('button', { name: 'Switch workspace' })
  await trigger.click()
  await page.getByRole('menuitem', { name, exact: true }).click()
  await page.waitForURL((url) => url.pathname === '/projects' &&
    url.searchParams.get('workspace') === expectedId)
  await trigger.and(page.locator('[aria-description=' + JSON.stringify(name) + ']')).waitFor()
}
const base = 'http://127.0.0.1:5179',
  projects = `${base}/projects?org=${org}`,
  settings = `${base}/settings/workspaces?org=${org}`
try {
  const p = await login(f.people.owner)
  await p.goto(projects)
  await p.getByRole('heading', { name: 'Projects', exact: true }).waitFor()
  const top = p.locator('.app-global-topbar')
  const rail = p.locator('.app-global-sidebar')
  const railWidth = (width) => p.waitForFunction((expected) =>
    document.querySelector('.app-global-sidebar')?.getBoundingClientRect().width === expected, width)
  const showAt = (width) => p.setViewportSize({ width, height: 1000 })
  assert.equal(Math.round((await top.boundingBox()).height), 48)
  await railWidth(232)
  assert.equal((await p.getByRole('main').boundingBox()).x, 232)
  const railSurface = rail.locator('.app-global-rail')
  const projectsNav = rail.getByRole('link', { name: 'Projects', exact: true })
  const sharedProjectsNav = rail.getByRole('link', { name: 'Shared projects', exact: true })
  await sharedProjectsNav.waitFor()
  assert.equal(await projectsNav.locator('xpath=following-sibling::*[1]').getAttribute('aria-label'), 'Shared projects')
  await sharedProjectsNav.click()
  await p.getByRole('heading', { name: 'Shared projects', exact: true }).waitFor()
  assert.equal(await sharedProjectsNav.getAttribute('aria-current'), 'page')
  await p.goto(projects)
  await p.getByRole('heading', { name: 'Projects', exact: true }).waitFor()
  const sidebarDisplay = rail.getByRole('button', { name: 'Sidebar display' })
  await showAt(1279)
  await railWidth(56)
  assert.equal(await railSurface.getAttribute('data-mode'), 'collapsed')
  await projectsNav.hover()
  await projectsNav.locator('.rail-tooltip').waitFor()
  assert.equal(await railSurface.getAttribute('data-expanded'), 'false')
  await showAt(1280)
  await railWidth(232)
  await sidebarDisplay.click()
  await p.getByRole('menuitemradio', { name: 'Expanded', exact: true }).click()
  await showAt(1100)
  await railWidth(232)
  await showAt(1023)
  await railWidth(56)
  await sidebarDisplay.click()
  assert.equal(await p.getByRole('menuitemradio', { name: 'Expanded', exact: true }).getAttribute('aria-checked'), 'true')
  await p.keyboard.press('Escape')
  await showAt(1024)
  await railWidth(232)
  await showAt(1440)
  await sidebarDisplay.click()
  await p.getByRole('menuitemradio', { name: 'Expand on hover', exact: true }).click()
  await p.getByRole('menu').waitFor({ state: 'hidden' })
  await railWidth(56)
  const mainLeft = (await p.getByRole('main').boundingBox()).x
  const iconLeft = (await projectsNav.locator('svg').boundingBox()).x
  const projectRowTop = (await projectsNav.boundingBox()).y
  const activeMenu = p.getByRole('menu')
  const orgSwitcher = top.getByRole('button', { name: 'Organisation switcher' })
  await p.mouse.move(500, 150)
  await p.waitForFunction(() => document.querySelector('.app-global-sidebar .app-global-rail')?.dataset.expanded === 'false')
  const orgBox = await orgSwitcher.boundingBox()
  await orgSwitcher.click()
  await activeMenu.waitFor()
  await activeMenu.evaluate(async (menu) => { await Promise.all(menu.getAnimations().map((animation) => animation.finished)) })
  const orgMenu = await activeMenu.boundingBox()
  assert.equal(Math.round(orgMenu.width), 280)
  assert(Math.abs(orgMenu.y - orgBox.y - orgBox.height - 6) <= 1)
  assert(orgMenu.height <= 360 && orgMenu.height > 36)
  if (await activeMenu.getByRole('menuitem').count() > 9) {
    assert(await activeMenu.evaluate((menu) => menu.scrollHeight > menu.clientHeight))
  }
  await p.mouse.move(iconLeft + 4, projectRowTop + 12)
  await p.waitForTimeout(280)
  assert.equal(await railSurface.getAttribute('data-expanded'), 'false')
  await p.keyboard.press('Escape')
  await activeMenu.waitFor({ state: 'hidden' })

  await p.mouse.move(500, 150)
  await top.getByRole('button', { name: 'Account menu' }).focus()
  await p.keyboard.press('Tab')
  const focusedNav = rail.getByRole('link', { name: 'Overview', exact: true }).and(p.locator(':focus-visible'))
  await focusedNav.waitFor()
  assert.deepEqual(await focusedNav.evaluate((element) => {
    const style = getComputedStyle(element)
    return [style.outlineWidth, style.outlineOffset, style.borderRadius]
  }), ['2px', '-2px', '8px'])
  await p.waitForFunction(() => document.querySelector('.app-global-sidebar .app-global-rail')?.dataset.expanded === 'true')
  await top.getByRole('button', { name: 'Account menu' }).focus()
  await p.waitForFunction(() => document.querySelector('.app-global-sidebar .app-global-rail')?.dataset.expanded === 'false')

  await p.evaluate(() => document.body.dispatchEvent(new DragEvent('dragstart', { bubbles: true })))
  await projectsNav.hover()
  await p.waitForTimeout(280)
  assert.equal(await railSurface.getAttribute('data-expanded'), 'false')
  await p.evaluate(() => document.body.dispatchEvent(new DragEvent('dragend', { bubbles: true })))
  await p.mouse.move(500, 150)
  await projectsNav.hover()
  assert.equal(await railSurface.getAttribute('data-expanded'), 'false')
  await p.waitForFunction(() => document.querySelector('.app-global-sidebar .app-global-rail')?.getBoundingClientRect().width === 232)
  assert.equal(await p.locator('.app-frame-body').evaluate((element) => getComputedStyle(element, '::after').opacity), '1')
  assert.equal((await p.getByRole('main').boundingBox()).x, mainLeft)
  assert.equal((await projectsNav.locator('svg').boundingBox()).x, iconLeft)
  await projectsNav.click()
  assert.equal(Math.round((await railSurface.boundingBox()).width), 56)
  assert.equal(await projectsNav.evaluate((element) => getComputedStyle(element).outlineStyle), 'none')

  const sidebarButton = await sidebarDisplay.boundingBox()
  await sidebarDisplay.click()
  await activeMenu.evaluate(async (menu) => { await Promise.all(menu.getAnimations().map((animation) => animation.finished)) })
  const sidebarMenu = await activeMenu.boundingBox()
  assert.equal(Math.round(sidebarMenu.width), 200)
  assert(Math.abs(sidebarMenu.x - sidebarButton.x - sidebarButton.width - 8) <= 1)
  await p.getByRole('menuitemradio', { name: 'Expanded', exact: true }).click()
  await railWidth(232)
  assert.equal(Math.round((await p.getByRole('main').boundingBox()).x), 232)
  await p.reload()
  await rail.getByRole('button', { name: 'Sidebar display' }).click()
  await p.getByRole('menuitemradio', { name: 'Collapsed', exact: true }).click()
  await railWidth(56)
  await projectsNav.hover()
  await projectsNav.locator('.rail-tooltip').waitFor()
  assert.equal(Math.round((await railSurface.boundingBox()).width), 56)
  for (const name of ['Switch workspace', 'Help', 'Account menu']) {
    await top.getByRole('button', { name, exact: true }).click()
    await activeMenu.evaluate(async (menu) => { await Promise.all(menu.getAnimations().map((animation) => animation.finished)) })
    const menuBox = await activeMenu.boundingBox()
    const menuWidth = { 'Switch workspace': 280, Help: 240, 'Account menu': 260 }[name]
    assert.equal(Math.round(menuBox.width), menuWidth)
    assert(menuBox.height <= 360)
    await p.keyboard.press('Escape')
    await activeMenu.waitFor({ state: 'hidden' })
  }
  const searchButton = top.getByRole('button', { name: 'Search', exact: true })
  await searchButton.click()
  const command = p.getByRole('dialog', { name: 'Search LIGN' })
  const commandInput = command.getByRole('combobox', { name: 'Search LIGN' })
  await commandInput.and(p.locator(':focus')).waitFor()
  await commandInput.fill('Courtyard')
  await command.getByRole('option', { name: /Courtyard House/ }).waitFor()
  await p.keyboard.press('Enter')
  await p.waitForURL((url) => url.pathname.endsWith('/project/' + active + '/overview'))
  const projectSwitcher = top.getByRole('button', { name: 'Switch project' })
  await projectSwitcher.getByText('Courtyard House', { exact: true }).waitFor()
  await projectSwitcher.click()
  await p.getByRole('menuitem', { name: 'Courtyard House', exact: true }).waitFor()
  await p.keyboard.press('Escape')
  await projectSwitcher.and(p.locator(':focus')).waitFor()
  await searchButton.focus()
  await p.keyboard.press('Control+k')
  await commandInput.and(p.locator(':focus')).waitFor()
  await commandInput.fill('Courtyard')
  await p.keyboard.press('Escape')
  await searchButton.and(p.locator(':focus')).waitFor()
  await p.getByRole('navigation', { name: 'Project sections', exact: true }).getByRole('link', { name: 'Brief', exact: true }).waitFor()
  await p.setViewportSize({ width: 820, height: 900 })
  const menuTrigger = top.getByRole('button', { name: 'Open menu' })
  await menuTrigger.click()
  const menu = p.getByRole('dialog', { name: 'Navigation' })
  await menu.getByRole('navigation', { name: 'Project sections', exact: true }).getByRole('link', { name: 'Brief', exact: true }).waitFor()
  await p.keyboard.press('Escape')
  await menuTrigger.and(p.locator(':focus')).waitFor()
  await p.setViewportSize({ width: 1440, height: 1000 })
  await p.goto(projects)

  await p.getByRole('link', { name: /Courtyard House/ }).waitFor()
  await p.getByRole('columnheader', { name: 'Lead', exact: true }).waitFor()
  await p.getByRole('row').filter({ hasText: 'Courtyard House' })
    .getByRole('link', { name: 'Gather requirements and references' }).waitFor()
  assert.equal(
    await p.getByRole('link', { name: /Completed Furniture/ }).count(),
    0,
  )
  assert.equal(
    await p.getByRole('navigation', { name: 'Workspace sections' }).count(),
    0,
  )
  await p.getByRole('tab', { name: /On hold/ }).click()
  await p.getByRole('link', { name: /Studio Refurbishment/ }).waitFor()
  assert.equal(new URL(p.url()).searchParams.get('status'), 'on_hold')
  await p.reload()
  await p.getByRole('link', { name: /Studio Refurbishment/ }).waitFor()
  await p.getByRole('link', { name: /Studio Refurbishment/ }).click()
  await p.getByRole('button', { name: 'Project actions' }).click()
  await p.getByRole('menuitem', { name: 'Archive', exact: true }).click()
  await p.getByRole('dialog', { name: 'Archive this project?' }).getByRole('button', { name: 'Confirm' }).click()
  await p.waitForURL((url) => url.pathname === '/projects' && url.searchParams.get('status') === 'on_hold')
  await p.getByRole('tab', { name: /Archived/ }).click()
  await p.getByRole('button', { name: 'Restore Studio Refurbishment' }).click()
  await p.getByRole('dialog', { name: 'Restore this project?' }).getByRole('button', { name: 'Restore project' }).click()
  await p.getByRole('link', { name: /Studio Refurbishment/ }).waitFor({ state: 'hidden' })
  await p.getByRole('tab', { name: /On hold/ }).click()
  await p.getByRole('link', { name: /Studio Refurbishment/ }).waitFor()
  await p.getByRole('tab', { name: /Closed/ }).click()
  await p.getByRole('link', { name: /Completed Furniture/ }).waitFor()
  await p.getByRole('tab', { name: /All/ }).click()
  await switchWorkspace(p, 'Default studio', first)
  await p
    .getByRole('searchbox', { name: 'Search name or code' })
    .fill('Courtyard')
  await p.getByRole('link', { name: /Courtyard House/ }).waitFor()
  assert.equal(new URL(p.url()).searchParams.get('workspace'), first)
  assert.equal(new URL(p.url()).searchParams.get('q'), 'Courtyard')
  await p.reload()
  await p.getByRole('link', { name: /Courtyard House/ }).waitFor()
  await p.getByRole('link', { name: /Courtyard House/ }).click()
  await p
    .getByRole('heading', { name: 'Courtyard House', exact: true })
    .waitFor()
  await p
    .getByRole('navigation', { name: 'Project sections', exact: true })
    .waitFor()
  await p.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Projects', exact: true }).click()
  await p.waitForURL((url) => url.pathname === '/projects' && url.searchParams.get('q') === 'Courtyard' && url.searchParams.get('workspace') === first)
  await p.getByRole('link', { name: /Courtyard House/ }).waitFor()
  assert.equal(await p.locator('.management-heading').getByRole('button', { name: 'New workspace', exact: true }).count(), 0)
  await p.getByRole('button', { name: 'Switch workspace' }).click()
  await p.getByRole('menuitem', { name: 'New workspace', exact: true }).click()
  const createWorkspace = p.getByRole('dialog', { name: 'New workspace' })
  await createWorkspace.getByLabel('Workspace name', { exact: true }).fill('Switching test workspace')
  await createWorkspace.getByRole('button', { name: 'Create workspace', exact: true }).click()
  await p.getByRole('button', { name: 'Switch to it', exact: true }).click()
  await p.waitForURL((url) => url.pathname === '/projects' && url.searchParams.get('workspace') !== first)
  const createdWorkspace = new URL(p.url()).searchParams.get('workspace')
  assert(createdWorkspace)
  const workspaceSwitcher = p.getByRole('banner').getByRole('button', { name: 'Switch workspace' })
  await workspaceSwitcher.getByText('Switching test workspace', { exact: true }).waitFor()
  await p.getByText('No active projects.', { exact: true }).waitFor()
  assert.equal(await p.getByRole('link', { name: /Courtyard House/ }).count(), 0)
  await p.reload()
  await workspaceSwitcher.getByText('Switching test workspace', { exact: true }).waitFor()

  await p.getByRole('button', { name: 'New project', exact: true }).click()
  const newProject = p.getByRole('dialog', { name: 'New project' })
  assert.equal(await newProject.getByRole('button', { name: 'Workspace', exact: true }).innerText(), 'Switching test workspace')
  await newProject.getByLabel('Project name', { exact: false }).fill('Workspace switch brief check')
  await newProject.getByRole('button', { name: 'Project type', exact: true }).click()
  await newProject.getByRole('option', { name: 'Architecture', exact: true }).click()
  await newProject.getByRole('button', { name: 'Create project' }).click()
  await p.waitForURL((url) => url.pathname.startsWith('/workspace/' + createdWorkspace + '/project/') &&
    url.pathname.endsWith('/brief'))
  const createdProject = new URL(p.url()).pathname.split('/')[4]
  assert.equal(ok(await service.from('projects').select('workspace_id')
    .eq('id', createdProject).single()).workspace_id, createdWorkspace)

  // Hold autosave back to exercise navigation with a genuinely unsaved brief.
  const saveBrief = '**/rpc/save_project_brief_with_approvers'
  await p.route(saveBrief, (route) => route.abort('failed'))
  const briefField = p.locator('textarea:visible').first()
  await briefField.fill('Unsaved workspace-switch test')
  const originalBriefPath = new URL(p.url()).pathname
  await workspaceSwitcher.click()
  await p.getByRole('menuitem', { name: 'Default studio', exact: true }).click()
  const leave = p.getByRole('dialog', { name: 'Leave this page?' })
  await leave.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(new URL(p.url()).pathname, originalBriefPath)
  assert.equal(await briefField.inputValue(), 'Unsaved workspace-switch test')
  assert.equal(await workspaceSwitcher.getAttribute('aria-description'), 'Switching test workspace')
  assert.equal(await p.evaluate(() => localStorage.getItem('lign.lastWorkspaceId')), createdWorkspace)
  await workspaceSwitcher.click()
  await p.getByRole('menuitem', { name: 'Default studio', exact: true }).click()
  await leave.getByRole('button', { name: 'Leave page', exact: true }).click()
  await p.waitForURL((url) => url.pathname === '/projects' && url.searchParams.get('workspace') === first)
  await p.unroute(saveBrief)
  await p.getByRole('link', { name: /Courtyard House/ }).waitFor()
  assert.equal(await p.getByRole('link', { name: /Workspace switch brief check/ }).count(), 0)
  await p.getByRole('tab', { name: /All/ }).click()
  await p.waitForURL((url) => url.searchParams.get('status') === 'all')
  await p.getByRole('tab', { name: /All/ }).and(p.locator('[aria-selected=true]')).waitFor()
  await p.getByRole('searchbox', { name: 'Search name or code' }).fill('Studio Refurbishment')
  await p.waitForURL((url) => url.searchParams.get('q') === 'Studio Refurbishment' && url.searchParams.get('status') === 'all')
  await switchWorkspace(p, 'Design team', second)
  assert.equal(new URL(p.url()).searchParams.get('q'), 'Studio Refurbishment')
  assert.equal(new URL(p.url()).searchParams.get('status'), 'all')
  await p.getByRole('link', { name: /Studio Refurbishment/ }).waitFor()

  // A studio owner who belongs to several organisations only sees workspaces from the current one.
  const otherStudioWorkspace = ok(await service.from('workspaces').select('name').eq('id', f.wsA).single()).name
  await workspaceSwitcher.click()
  assert.equal(await p.getByRole('menuitem', { name: otherStudioWorkspace, exact: true }).count(), 0)
  await p.getByRole('menuitem', { name: 'All workspaces', exact: true }).click()
  await p.waitForURL((url) => url.pathname === '/projects' && !url.searchParams.has('workspace'))
  await p.getByRole('searchbox', { name: 'Search name or code' }).fill('')
  await p.getByRole('link', { name: /Courtyard House/ }).waitFor()
  await p.getByRole('link', { name: /Workspace switch brief check/ }).waitFor()
  await p.screenshot({ path: 'ops/.tmp/navigation-projects-desktop.png', fullPage: true })

  const junior = await login(f.people.junior)
  await junior.goto(projects)
  const juniorSwitcher = junior.getByRole('banner').getByRole('button', { name: 'Switch workspace' })
  await juniorSwitcher.click()
  await junior.getByRole('menuitem', { name: 'Default studio', exact: true }).waitFor()
  assert.equal(await junior.getByRole('menuitem', { name: 'Design team', exact: true }).count(), 0)
  assert.equal(await junior.getByRole('menuitem', { name: 'Switching test workspace', exact: true }).count(), 0)
  await junior.getByRole('menuitem', { name: 'Default studio', exact: true }).click()
  await junior.waitForURL((url) => url.searchParams.get('workspace') === first)
  await junior.getByRole('link', { name: /Courtyard House/ }).waitFor()
  assert.equal(await junior.getByRole('button', { name: 'New project', exact: true }).count(), 0)
  await junior.close()
  // A project invitation from another studio does not add a studio switcher option.
  const otherStudio = ok(await service.from('organizations').select('name').eq('id', f.orgId).single())
  const thisStudio = ok(await service.from('organizations').select('name').eq('id', org).single())
  const outsideProject = ok(await service.from('projects').select('name').eq('id', f.pA1).single())
  const studioTester = { email: 'studio-switch-' + Date.now() + '@example.test' }
  const testUser = ok(await service.auth.admin.createUser({
    ...studioTester, password: f.password, email_confirm: true,
  })).user
  async function grantStudio(organizationId) {
    ok(await service.from('organization_members').insert({
      organization_id: organizationId, user_id: testUser.id,
      role: 'member', status: 'active', activated_at: new Date().toISOString(),
    }))
  }
  const invitation = ok(await owner.rpc('invite_project_participant', {
    p_workspace_id: f.wsA, p_project_id: f.pA1,
    p_email: studioTester.email, p_role: 'reviewer',
    p_professional_label: 'Landscape architect', p_can_submit: true,
  }))[0]
  const externalOnly = await login(studioTester)
  await externalOnly.goto(base + '/invite/' + invitation.out_token)
  await externalOnly.getByRole('button', { name: 'Accept invitation', exact: true }).click()
  await externalOnly.getByText("You're in.", { exact: true }).waitFor()
  for (const url of [
    '/dashboard',
    '/overview?org=' + f.orgId,
    '/projects?org=' + f.orgId,
    '/people?org=' + f.orgId,
    '/workspace/' + f.wsA + '/overview',
  ]) {
    await externalOnly.goto(base + url)
    await externalOnly.waitForURL((location) => location.pathname === '/shared-projects')
    await externalOnly.getByRole('link', { name: outsideProject.name, exact: true }).waitFor()
  }
  await externalOnly.getByRole('link', { name: outsideProject.name, exact: true }).click()
  await externalOnly.getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Shared projects', exact: true }).waitFor()
  assert.equal(await externalOnly.getByRole('navigation', { name: 'Main', exact: true })
    .getByRole('link', { name: 'Shared projects', exact: true }).getAttribute('aria-current'), 'page')
  await externalOnly.close()

  await grantStudio(org)
  ok(await owner.rpc('assign_workspace_architect', {
    p_workspace_id: first, p_user_id: testUser.id, p_role: 'member',
  }))
  const oneStudio = await login(studioTester)
  const membershipRequest = (url) => url.pathname.endsWith('/organization_members')
    && (url.searchParams.get('select') ?? '').includes('organization:organizations!')
  await oneStudio.route(membershipRequest, (route) => route.fulfill({
    status: 403, json: { code: 'PGRST301', message: 'Simulated studio membership read failure' },
  }))
  for (const path of ['/workspace/' + first + '/overview', '/dashboard']) {
    await oneStudio.goto(base + path)
    await oneStudio.getByRole('alert').getByText('Could not check studio access.', { exact: true }).waitFor()
    assert.equal(new URL(oneStudio.url()).pathname, path)
  }
  await oneStudio.unroute(membershipRequest)
  await oneStudio.getByRole('alert').getByRole('button', { name: 'Retry', exact: true }).click()
  await oneStudio.waitForURL((url) => url.pathname === '/overview' && url.searchParams.get('org') === org)
  await oneStudio.goto(projects)
  const singleHeader = oneStudio.getByRole('banner')
  await singleHeader.getByText(thisStudio.name, { exact: true }).waitFor()
  await singleHeader.getByRole('button', { name: 'Organisation switcher' }).waitFor()
  await singleHeader.getByRole('button', { name: 'Switch workspace' }).waitFor()
  await oneStudio.getByRole('link', { name: 'Shared projects', exact: true }).click()
  await oneStudio.getByRole('heading', { name: otherStudio.name, exact: true }).waitFor()
  await oneStudio.reload()
  await oneStudio.getByRole('heading', { name: 'Shared projects', exact: true }).waitFor()
  await oneStudio.getByRole('main').getByRole('link', { name: 'Back to ' + thisStudio.name, exact: true }).waitFor()
  await oneStudio.getByRole('link', { name: outsideProject.name, exact: true }).click()
  await oneStudio.reload()
  await singleHeader.getByRole('link', { name: 'Back to ' + thisStudio.name, exact: true }).click()
  await oneStudio.waitForURL((url) => url.pathname === '/overview' && url.searchParams.get('org') === org)
  await oneStudio.close()

  await grantStudio(f.orgId)
  const twoStudios = await login(studioTester)
  await twoStudios.goto(projects)
  const multiHeader = twoStudios.getByRole('banner')
  const studioSwitcher = multiHeader.getByRole('button', { name: 'Organisation switcher' })
  await studioSwitcher.click()
  assert.equal(await twoStudios.getByRole('textbox', { name: 'Search organisation' }).count(), 0)
  await twoStudios.getByRole('menuitem', { name: otherStudio.name, exact: true }).click()
  await twoStudios.waitForURL((url) => url.pathname === '/overview' && url.searchParams.get('org') === f.orgId)
  await studioSwitcher.getByText(otherStudio.name, { exact: true }).waitFor()
  await twoStudios.getByRole('link', { name: 'Projects', exact: true }).click()
  await twoStudios.waitForURL((url) => url.pathname === '/projects' && url.searchParams.get('org') === f.orgId)
  for (let index = 0; index < 4; index++) {
    const extraStudio = ok(await service.from('organizations').insert({
      name: 'Search fixture ' + index, slug: 'shell-search-' + Date.now() + '-' + index,
    }).select('id').single()).id
    await grantStudio(extraStudio)
  }
  await twoStudios.reload()
  await studioSwitcher.click()
  const orgSearch = twoStudios.getByRole('textbox', { name: 'Search organisation' })
  await orgSearch.fill('Search fixture 1')
  assert.equal(await twoStudios.getByRole('menuitem', { name: 'Search fixture 1', exact: true }).count(), 1)
  assert.equal(await twoStudios.getByRole('menuitem', { name: 'Search fixture 2', exact: true }).count(), 0)
  await twoStudios.keyboard.press('Escape')
  await twoStudios.close()

  for (const url of [
    `/workspaces/${first}`,
    `/workspaces/${first}/projects`,
    `/workspace/${first}/projects`,
  ]) {
    await p.goto(base + url)
    await p.waitForURL(
      (u) =>
        u.pathname === '/projects' && u.searchParams.get('workspace') === first,
    )
    await p.getByRole('heading', { name: 'Projects', exact: true }).waitFor()
  }
  await p.goto(`${base}/my-work?org=${org}`)
  await p.waitForURL((u) => u.pathname === '/overview')
  await p
    .getByRole('heading', { name: /Good (morning|afternoon|evening),/ })
    .waitFor()
  await p.goto(`${base}/workspaces?org=${org}`)
  await p.waitForURL((u) => u.pathname === '/settings/workspaces')
  await p.getByRole('heading', { name: 'Workspaces', exact: true }).waitFor()
  const settingsNav = p.getByRole('navigation', { name: 'Settings', exact: true })
  assert.equal(await settingsNav.getByRole('link', { name: 'Workspaces', exact: true }).getAttribute('aria-current'), 'page')
  assert.equal(await settingsNav.getByRole('link', { name: 'Members & access' }).count(), 0)
  await rail.getByRole('link', { name: 'People', exact: true }).click()
  await p.waitForURL((url) => url.pathname === '/people' && url.searchParams.get('org') === org)
  await p.goto(settings)
  await p.getByRole('button', { name: 'Default studio', exact: true }).waitFor()
  assert.equal(
    await p.getByRole('searchbox', { name: 'Search workspaces' }).count(),
    0,
  )
  const defaultRow = p.getByRole('row').filter({
    has: p.getByRole('button', { name: 'Default studio', exact: true }),
  })
  const directory = p.getByRole('table', { name: 'Workspace settings' })
  await directory.getByRole('columnheader', { name: 'Lead' }).waitFor()
  assert.equal(await directory.evaluate((element) => getComputedStyle(element.parentElement).padding), '0px')
  assert.equal(await directory.getByRole('columnheader', { name: 'Created' }).count(), 0)
  assert.equal(await p.locator('.studio-settings-heading').getByRole('button', { name: 'New workspace' }).count(), 1)
  const roster = defaultRow.getByRole('link', { name: /Manage members for Default studio/ })
  assert.equal(new URL(await roster.getAttribute('href'), base).searchParams.get('workspace'), first)
  await defaultRow.locator('.workspace-directory-roster .workspace-directory-avatar').first().waitFor()
  await roster.hover()
  await p.getByRole('tooltip').waitFor()
  await showAt(700)
  await defaultRow.getByText(/^Lead /).waitFor()
  assert.equal(await directory.getByRole('columnheader', { name: 'Lead' }).isVisible(), false)
  assert.equal(await directory.evaluate((element) => element.scrollWidth <= element.clientWidth), true)
  await showAt(1440)
  await defaultRow.getByRole('button', { name: 'Workspace actions' }).click()
  await p.getByRole('menuitem', { name: /^Created / }).waitFor()
  await p.getByText('Set another default first', { exact: true }).waitFor()
  assert.equal(
    await p
      .getByRole('menuitem', { name: 'Archive', exact: true })
      .getAttribute('aria-disabled'),
    'true',
  )
  await p.keyboard.press('Escape')
  const otherRow = p.getByRole('row').filter({
    has: p.getByRole('button', { name: 'Design team', exact: true }),
  })
  await otherRow.getByRole('button', { name: 'Workspace actions' }).click()
  await p.getByRole('menuitem', { name: 'Change lead', exact: true }).click()
  await p
    .getByRole('dialog')
    .getByRole('combobox', { name: 'Workspace lead' })
    .waitFor()
  await p
    .getByRole('dialog')
    .getByRole('combobox', { name: 'New workspace member', exact: true })
    .selectOption(f.people.senior.userId)
  await p
    .getByRole('dialog')
    .getByRole('button', { name: 'Add member', exact: true })
    .click()
  await p
    .getByRole('dialog')
    .getByRole('heading', { name: 'Members (2)', exact: true })
    .waitFor()
  await p
    .getByRole('dialog')
    .getByRole('button', { name: 'Save changes', exact: true })
    .click()
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  await otherRow.getByRole('button', { name: 'Workspace actions' }).click()
  await p.getByRole('menuitem', { name: 'Set as default', exact: true }).click()
  await otherRow.getByText('Default', { exact: true }).waitFor()
  await otherRow.getByRole('button', { name: 'Workspace actions' }).click()
  await p.getByRole('menuitem', { name: 'Archive', exact: true }).waitFor()
  assert.equal(
    await p
      .getByRole('menuitem', { name: 'Archive', exact: true })
      .getAttribute('aria-disabled'),
    'true',
  )
  await p.keyboard.press('Escape')
  await defaultRow.getByRole('button', { name: 'Workspace actions' }).click()
  await p.getByRole('menuitem', { name: 'Archive', exact: true }).click()
  await p
    .getByRole('dialog')
    .getByRole('heading', { name: 'Archive workspace?', exact: true })
    .waitFor()
  await p
    .getByRole('dialog')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click()
  await p.getByRole('button', { name: 'New workspace', exact: true }).click()
  await p
    .getByRole('dialog')
    .getByLabel('Workspace name', { exact: true })
    .fill('Samples team')
  await p
    .getByRole('dialog')
    .getByRole('button', { name: 'Create workspace', exact: true })
    .click()
  await p.getByRole('button', { name: 'Samples team', exact: true }).waitFor()
  assert.equal(new URL(p.url()).pathname, '/settings/workspaces')
  await workspaceSwitcher.click()
  await p.getByRole('menuitem', { name: 'Samples team', exact: true }).waitFor()
  await p.keyboard.press('Escape')
  await p.getByRole('menuitem', { name: 'Samples team', exact: true }).waitFor({ state: 'hidden' })
  await p.screenshot({
    path: 'ops/.tmp/navigation-workspaces-desktop.png',
    fullPage: true,
  })
  await p.getByRole('navigation', { name: 'Settings', exact: true }).getByRole('link', { name: 'General', exact: true }).click()
  await p
    .getByRole('heading', { name: 'General', exact: true })
    .waitFor()
  assert.equal(await p.getByRole('heading', { level: 1 }).count(), 1)
  assert.equal(await settingsNav.getByRole('link', { name: 'Members & access' }).count(), 0)
  await p.goto(`${base}/settings/members?org=${org}`)
  await p.waitForURL((url) => url.pathname === '/people' && url.searchParams.get('org') === org)
  await p.getByRole('heading', {name:'People',exact:true}).waitFor()
  await p.goto(`${base}/settings/organisation?org=${org}`)
  await p.getByRole('navigation', { name: 'Settings', exact: true }).getByRole('link', { name: 'Billing', exact: true }).click()
  await p
    .getByText('Billing management is not available during the beta.', {
      exact: true,
    })
    .waitFor()
  await p.goto(settings)
  await p.getByRole('button', { name: 'Default studio', exact: true }).click()
  await p
    .getByRole('dialog')
    .getByRole('link', { name: 'Manage members', exact: true })
    .click()
  await p.waitForURL(
    (u) =>
      u.pathname === '/people' &&
      u.searchParams.get('workspace') === first,
  )
  await p.getByRole('heading', { name: 'People', exact: true }).waitFor()
  assert.equal(await p.getByLabel('Workspace', { exact: true }).count(), 0)
  await p.getByRole('banner').getByRole('button', { name: 'Switch workspace' })
    .and(p.locator('[aria-description="Default studio"]')).waitFor()
  for (const viewport of [
    { width: 1024, height: 768 },
    { width: 768, height: 1024 },
  ]) {
    await p.setViewportSize(viewport)
    await p.goto(projects)
    await p.getByRole('link', { name: /Courtyard House/ }).waitFor()
    await switchWorkspace(p, 'Switching test workspace', createdWorkspace)
    await p.getByRole('link', { name: /Workspace switch brief check/ }).waitFor()
    await switchWorkspace(p, 'Default studio', first)
    await p.getByRole('link', { name: /Courtyard House/ }).waitFor()
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    )
    await p.screenshot({
      path: `ops/.tmp/navigation-projects-ipad-${viewport.width}.png`,
      fullPage: true,
    })
    await p.goto(settings)
    await p.getByRole('button', { name: 'Design team', exact: true }).waitFor()
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    )
    await p.screenshot({
      path: `ops/.tmp/navigation-settings-ipad-${viewport.width}.png`,
      fullPage: true,
    })
  }
  const memberPage = await login(f.people.junior)
  await memberPage.goto(settings)
  await memberPage
    .getByRole('alert')
    .filter({ hasText: 'Only organisation owners and administrators' })
    .waitFor()
  assert.equal(
    await memberPage
      .getByRole('navigation', { name: 'Settings', exact: true }).getByRole('link', { name: 'Workspaces', exact: true })
      .count(),
    0,
  )
  await memberPage.goto(`${base}/my-work?org=${org}`)
  await memberPage.waitForURL((u) => u.pathname === '/overview')
  await memberPage
    .getByRole('heading', { name: /Good (morning|afternoon|evening),/ })
    .waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'PASS desktop/iPad Projects, workspace and studio switching, external project isolation, URL filters, archive recovery, all redirects, unchanged project details, settings tabs/actions/default protection and workspace-filtered People',
  )
} catch (e) {
  for (const c of contexts)
    for (const p of c.pages()) {
      console.log(p.url(), (await p.locator('body').innerText()).slice(-5000))
      await p.screenshot({
        path: 'ops/.tmp/navigation-browser-failure.png',
        fullPage: true,
      })
    }
  throw e
} finally {
  await browser.close()
}
