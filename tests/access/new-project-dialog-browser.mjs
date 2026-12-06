// Local-only desktop/iPad creation UI; all writes use the existing project/invitation APIs.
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
const host = new URL(cfg.API_URL)
assert(
  ['127.0.0.1', 'localhost'].includes(host.hostname) && host.port === '58321',
)
const opts = { auth: { persistSession: false, autoRefreshToken: false } },
  service = createClient(cfg.API_URL, cfg.SERVICE_ROLE_KEY, opts),
  api = createClient(cfg.API_URL, cfg.ANON_KEY, opts),
  ok = (r) => {
    assert.equal(r.error, null, r.error?.message)
    return r.data
  },
  stamp = Date.now()
ok(
  await api.auth.signInWithPassword({
    email: f.people.owner.email,
    password: f.password,
  }),
)
const org = ok(
  await service
    .from('organizations')
    .insert({
      name: 'Project dialog ' + stamp,
      slug: 'project-dialog-' + stamp,
    })
    .select('id')
    .single(),
).id
for (const [person, role] of [
  [f.people.owner, 'owner'],
  [f.people.senior, 'member'],
])
  ok(
    await service
      .from('organization_members')
      .insert({
        organization_id: org,
        user_id: person.userId,
        role,
        status: 'active',
        activated_at: new Date().toISOString(),
      }),
  )
async function ws(name) {
  return ok(
    await api.rpc('create_workspace_team', {
      p_organization_id: org,
      p_name: name,
      p_lead_user_id: f.people.owner.userId,
      p_member_user_ids: [f.people.senior.userId],
    }),
  )
}
const a = await ws('Residential'),
  b = await ws('Commercial')
for (const [workspace, code] of [
  [a, 'NGF'],
  [a, 'NGF2'],
  [b, 'NGF'],
])
  ok(
    await api.rpc('create_project_with_client', {
      p_workspace_id: workspace,
      p_name: 'Existing ' + workspace.slice(0, 4) + code,
      p_code: code,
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
  errors = []
const base = 'http://127.0.0.1:5179',
  url = `${base}/projects?org=${org}&workspace=${a}`,
  dialog = (p) => p.getByRole('dialog', { name: 'New project', exact: true })
async function login(touch = false) {
  const c = await browser.newContext({
    viewport: touch
      ? { width: 1024, height: 768 }
      : { width: 1440, height: 900 },
    hasTouch: touch,
  })
  contexts.push(c)
  await c.route('**/*', (r) =>
    new URL(r.request().url()).hostname.endsWith('supabase.co')
      ? r.abort('blockedbyclient')
      : r.continue(),
  )
  const p = await c.newPage()
  p.setDefaultTimeout(30000)
  p.on('pageerror', (e) => errors.push(e.message))
  await signInLocal(p, base, f.people.owner.email, f.password)
  return p
}
async function open(p) {
  await p
    .getByRole('button', { name: 'New project', exact: true })
    .first()
    .click()
  await dialog(p).getByLabel('Project name', { exact: true }).waitFor()
}
async function fits(p) {
  await dialog(p).evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
  const box = await dialog(p).boundingBox()
  assert.equal(Math.round(box.width), 520)
  assert(box.height <= Math.min((await p.viewportSize()).height * 0.8, 760) + 1)
  assert(
    box.y >= 0 && box.y + box.height <= (await p.viewportSize()).height + 1,
  )
  assert(
    await dialog(p)
      .locator('.modal-body')
      .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    'Default dialog body should not scroll',
  )
}
try {
  const p = await login()
  await p.goto(url)
  await open(p)
  assert(
    await dialog(p)
      .getByLabel('Project name', { exact: true })
      .evaluate((el) => el === document.activeElement),
  )
  assert.equal(
    await dialog(p).getByLabel('Workspace', { exact: true }).inputValue(),
    a,
  )
  assert(
    await dialog(p)
      .getByRole('button', { name: 'Create and write brief', exact: true })
      .isDisabled(),
  )
  await fits(p)
  assert.equal(await dialog(p).getAttribute('aria-modal'), 'true')
  assert.equal(await dialog(p).getAttribute('data-size'), 'md')
  const overlay = p.locator('.modal-overlay')
  assert.equal(await overlay.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(26, 25, 22, 0.48)')
  assert.equal(await overlay.evaluate((el) => getComputedStyle(el).backdropFilter), 'none')
  await p.waitForFunction(() => document.body.hasAttribute('data-scroll-locked'))
  await p.mouse.click(4, 4)
  await dialog(p).waitFor({ state: 'hidden' })
  await p.waitForFunction(() => document.activeElement?.textContent?.includes('New project'))
  await open(p)
  await dialog(p)
    .getByLabel('Project name', { exact: true })
    .fill('Northgate Flagship')
  await dialog(p)
    .locator('.project-code-pill')
    .filter({ hasText: /^NGF3$/ })
    .waitFor()
  await dialog(p).getByText('NGF is taken', { exact: true }).waitFor()
  assert(
    await dialog(p)
      .getByRole('button', { name: 'Create and write brief', exact: true })
      .isEnabled(),
  )
  assert(
    (
      await dialog(p)
        .getByLabel('Lead', { exact: true })
        .locator('option:checked')
        .innerText()
    ).includes('(you)'),
  )
  await dialog(p).getByLabel('Workspace', { exact: true }).selectOption(b)
  await dialog(p)
    .locator('.project-code-pill')
    .filter({ hasText: /^NGF2$/ })
    .waitFor()
  await dialog(p).getByLabel('Workspace', { exact: true }).selectOption(a)
  await dialog(p)
    .locator('.project-code-pill')
    .filter({ hasText: /^NGF3$/ })
    .waitFor()
  await dialog(p).getByRole('button', { name: 'Edit', exact: true }).click()
  await dialog(p).getByLabel('Project code', { exact: true }).fill('BAD!')
  assert(
    await dialog(p)
      .getByRole('button', { name: 'Create and write brief', exact: true })
      .isEnabled(),
  )
  await dialog(p)
    .getByRole('button', { name: 'Create and write brief', exact: true })
    .click()
  await dialog(p)
    .getByRole('alert')
    .filter({ hasText: 'Use up to 16' })
    .waitFor()
  await dialog(p).getByLabel('Project code', { exact: true }).fill('NGF')
  await dialog(p).getByLabel('Lead', { exact: true }).focus()
  await dialog(p)
    .locator('.project-code-pill')
    .filter({ hasText: /^NGF3$/ })
    .waitFor()
  const one = `client-one-${stamp}@example.test`,
    two = `client-two-${stamp}@example.test`,
    email = dialog(p).getByLabel('Invite client to approve', { exact: true })
  await email.fill('broken')
  await email.press('Enter')
  await dialog(p)
    .getByRole('alert')
    .filter({ hasText: "That doesn't look" })
    .waitFor()
  await email.fill(one)
  await email.press(',')
  await dialog(p)
    .getByRole('button', { name: 'Remove ' + one, exact: true })
    .waitFor()
  await email.fill(two)
  await email.press('Enter')
  await dialog(p)
    .getByRole('button', { name: 'Remove ' + two, exact: true })
    .click()
  await email.fill(two)
  await email.press('Enter')
  await dialog(p)
    .getByRole('button', { name: 'Client details', exact: true })
    .click()
  assert.equal(await dialog(p).getByLabel('Email', { exact: true }).count(), 0)
  await dialog(p)
    .getByLabel('Company', { exact: true })
    .fill('Northgate retail')
  await dialog(p)
    .getByLabel('Contact name', { exact: true })
    .fill('Taylor Client')
  await dialog(p).getByLabel('Phone', { exact: true }).fill('+91 9999999999')
  await dialog(p)
    .getByRole('button', { name: 'Client details', exact: true })
    .click()
  await p.screenshot({ path: 'ops/.tmp/new-project-desktop.png' })
  await fits(p)
  await dialog(p)
    .getByRole('button', { name: 'Create and write brief', exact: true })
    .click()
  await p.waitForURL((u) => u.pathname.endsWith('/brief'))
  const id = /\/(?:project|projects)\/([^/]+)\/brief$/.exec(new URL(p.url()).pathname)[1]
  await p.getByRole('navigation', { name: 'Brief sections', exact: true }).waitFor()
  const created = ok(
    await service
      .from('projects')
      .select(
        'workspace_id,code,client_company,client_contact_name,client_email,client_phone,description',
      )
      .eq('id', id)
      .single(),
  )
  assert.deepEqual(created, {
    workspace_id: a,
    code: 'NGF3',
    client_company: 'Northgate retail',
    client_contact_name: 'Taylor Client',
    client_email: one,
    client_phone: '+91 9999999999',
    description: null,
  })
  const stakeholders = ok(
    await service
      .from('stakeholders')
      .select('id,email')
      .eq('workspace_id', a)
      .in('email', [one, two]),
  )
  assert.equal(stakeholders.length, 2)
  const participants = ok(
    await service
      .from('project_participants')
      .select('stakeholder_id,workspace_member_id,role')
      .eq('project_id', id),
  )
  for (const s of stakeholders)
    assert(
      participants.some(
        (pp) => pp.stakeholder_id === s.id && pp.role === 'approver',
      ),
    )
  assert.equal(
    ok(
      await service
        .from('email_outbox')
        .select('id')
        .in('to_email', [one, two]),
    ).length,
    2,
  )
  // Discard confirmation only follows typed content; focus remains inside the modal.
  await p.goto(url)
  await open(p)
  await dialog(p)
    .getByLabel('Project name', { exact: true })
    .fill('Unsaved project')
  await p.keyboard.press('Escape')
  const discard = p.getByRole('dialog', { name: 'Discard changes?', exact: true })
  await discard.waitFor()
  await p.waitForFunction(() => document.activeElement?.textContent?.trim() === 'Cancel')
  await p.mouse.click(4, 4)
  assert(await discard.isVisible())
  await discard.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog(p).waitFor()
  assert.equal(
    await dialog(p).getByLabel('Project name', { exact: true }).inputValue(),
    'Unsaved project',
  )
  await dialog(p).getByRole('button', { name: 'Cancel', exact: true }).click()
  await discard.getByRole('button', { name: 'Discard changes', exact: true }).click()
  await dialog(p).waitFor({ state: 'hidden' })
  await p.waitForFunction(() => document.activeElement?.textContent?.includes('New project'))
  const touch = await login(true)
  await touch.goto(url)
  await open(touch)
  await fits(touch)
  await touch.screenshot({ path: 'ops/.tmp/new-project-ipad-landscape.png' })
  await touch.setViewportSize({ width: 768, height: 1024 })
  await fits(touch)
  await touch.screenshot({ path: 'ops/.tmp/new-project-ipad-portrait.png' })
  await touch.setViewportSize({ width: 1024, height: 650 })
  await dialog(touch)
    .getByRole('button', { name: 'Client details', exact: true })
    .click()
  const body = dialog(touch).locator('.modal-body')
  assert(await body.evaluate((el) => el.scrollHeight > el.clientHeight))
  assert(
    await dialog(touch)
      .getByRole('button', { name: 'Create and write brief', exact: true })
      .isVisible(),
  )
  await touch.keyboard.press('Escape')
  await dialog(touch).waitFor({ state: 'hidden' })
  await touch.setViewportSize({ width: 390, height: 844 })
  await open(touch)
  await dialog(touch).locator('.modal-header').waitFor()
  await dialog(touch).evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
  const mobile = await dialog(touch).boundingBox()
  assert(Math.abs(mobile.width - 390) <= 1)
  assert(Math.abs(mobile.y + mobile.height - 844) <= 1)
  // Name alone creates a project with the signed-in lead, and Enter submits.
  await touch.setViewportSize({ width: 1024, height: 768 })
  await touch.goto(`${base}/projects?org=${org}&workspace=${b}`)
  await open(touch)
  assert.equal(
    await dialog(touch).getByLabel('Workspace', { exact: true }).inputValue(),
    b,
  )
  await dialog(touch)
    .getByLabel('Project name', { exact: true })
    .fill('Name only project')
  await dialog(touch).getByLabel('Project name', { exact: true }).press('Enter')
  await touch.waitForURL((u) => u.pathname.endsWith('/brief'))
  // Single-workspace organisations omit the selector; a recorded contact doesn't receive access.
  const solo = ok(
    await service
      .from('organizations')
      .insert({
        name: 'Solo project dialog ' + stamp,
        slug: 'solo-project-dialog-' + stamp,
      })
      .select('id')
      .single(),
  ).id
  ok(
    await service
      .from('organization_members')
      .insert({
        organization_id: solo,
        user_id: f.people.owner.userId,
        role: 'owner',
        status: 'active',
        activated_at: new Date().toISOString(),
      }),
  )
  const soloWs = ok(
    await api.rpc('create_workspace_team', {
      p_organization_id: solo,
      p_name: 'Solo team',
      p_lead_user_id: f.people.owner.userId,
      p_member_user_ids: [],
    }),
  )
  await p.goto(`${base}/projects?org=${solo}&workspace=${soloWs}`)
  await p.reload()
  await open(p)
  assert.equal(
    await dialog(p).getByLabel('Workspace', { exact: true }).count(),
    0,
  )
  await dialog(p)
    .getByLabel('Project name', { exact: true })
    .fill('Contact only')
  await dialog(p)
    .getByRole('button', { name: 'Client details', exact: true })
    .click()
  await dialog(p).getByLabel('Email', { exact: true }).fill('bad')
  await dialog(p)
    .getByRole('button', { name: 'Create and write brief', exact: true })
    .click()
  await dialog(p)
    .getByRole('alert')
    .filter({ hasText: 'valid contact email' })
    .waitFor()
  await dialog(p)
    .getByLabel('Email', { exact: true })
    .fill('contact-only@example.test')
  await dialog(p)
    .getByRole('button', { name: 'Create and write brief', exact: true })
    .click()
  await p.waitForURL((u) => u.pathname.endsWith('/brief'))
  assert.equal(
    ok(
      await service
        .from('stakeholders')
        .select('id')
        .eq('workspace_id', soloWs),
    ).length,
    0,
  )
  assert.deepEqual(errors, [])
  console.log(
    'PASS desktop/iPad compact form, workspace defaults, code collisions/editing, email chips, existing stakeholder/approver and email queue paths, brief navigation, contact-only details, Enter/Escape and discard confirmation',
  )
} catch (e) {
  for (const c of contexts)
    for (const p of c.pages()) {
      console.log(p.url(), (await p.locator('body').innerText()).slice(-4500))
      await p.screenshot({
        path: 'ops/.tmp/new-project-failure-' + contexts.indexOf(c) + '.png',
      })
    }
  throw e
} finally {
  await browser.close()
}
