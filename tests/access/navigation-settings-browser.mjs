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
const base = 'http://127.0.0.1:5179',
  projects = `${base}/projects?org=${org}`,
  settings = `${base}/settings/workspaces?org=${org}`
try {
  const p = await login(f.people.owner)
  await p.goto(projects)
  await p.getByRole('heading', { name: 'Projects', exact: true }).waitFor()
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
  await p
    .getByRole('combobox', { name: 'Workspace', exact: true })
    .selectOption(first)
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
  await p.getByRole('button', { name: 'New workspace', exact: true }).click()
  await p.getByRole('dialog', { name: 'New workspace' }).waitFor()
  await p.keyboard.press('Escape')
  await p.getByRole('dialog', { name: 'New workspace' }).waitFor({ state: 'hidden' })
  await p.screenshot({
    path: 'ops/.tmp/navigation-projects-desktop.png',
    fullPage: true,
  })
  await p.getByRole('button', { name: 'New project', exact: true }).click()
  await p
    .getByRole('dialog')
    .getByRole('combobox', { name: 'Workspace', exact: true })
    .selectOption(first)
  await p.getByLabel('Project name', { exact: false }).waitFor()
  await p.keyboard.press('Escape')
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
  await p.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
  await p.getByRole('button', { name: 'Default studio', exact: true }).waitFor()
  assert.equal(
    await p.getByRole('textbox', { name: 'Search workspaces' }).count(),
    0,
  )
  const defaultRow = p.getByRole('row').filter({
    has: p.getByRole('button', { name: 'Default studio', exact: true }),
  })
  await defaultRow.getByRole('button', { name: 'Workspace actions' }).click()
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
    .getByLabel('Default workspace', { exact: true })
    .check()
  await p
    .getByRole('dialog')
    .getByRole('button', { name: 'Save changes', exact: true })
    .click()
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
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
  await p
    .getByRole('dialog')
    .getByRole('heading', { name: 'Workspace settings', exact: true })
    .waitFor()
  assert.equal(new URL(p.url()).pathname, '/settings/workspaces')
  await p
    .getByRole('dialog')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click()
  await p.getByRole('button', { name: 'Samples team', exact: true }).waitFor()
  await p.screenshot({
    path: 'ops/.tmp/navigation-workspaces-desktop.png',
    fullPage: true,
  })
  await p.getByRole('tab', { name: 'Organisation', exact: true }).click()
  await p
    .getByRole('heading', { name: 'Organisation settings', exact: true })
    .waitFor()
  assert.equal(await p.getByRole('heading', { level: 1 }).count(), 1)
  assert.equal(await p.getByRole('tab', {name:'Members & access',exact:true}).count(),0)
  await p.goto(`${base}/settings/members?org=${org}`)
  await p.waitForURL(u=>u.pathname==='/people')
  await p.getByRole('heading', {name:'People',exact:true}).waitFor()
  await p.goto(`${base}/settings/organisation?org=${org}`)
  await p.getByRole('tab', { name: 'Billing', exact: true }).click()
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
  await p.getByLabel('Workspace', { exact: true }).waitFor()
  assert.equal(
    await p.getByLabel('Workspace', { exact: true }).inputValue(),
    first,
  )
  for (const viewport of [
    { width: 1024, height: 768 },
    { width: 768, height: 1024 },
  ]) {
    await p.setViewportSize(viewport)
    await p.goto(projects)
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
      .getByRole('tab', { name: 'Workspaces', exact: true })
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
    'PASS desktop/iPad Projects, URL filters, named project lead, archive recovery, all redirects, unchanged project details, settings tabs/actions/default protection and workspace-filtered People',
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
