// Local-only desktop, iPad and bottom-docked project creation checks.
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
ok(await service.from('organizations').update({ settings: { default_workspace_id: a } }).eq('id', org))
ok(await api.rpc('crm_set_module', { p_org: org, p_enabled: true, p_access: 'owners_admins' }))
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
      : { width: 1440, height: 800 },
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
  if (p.viewportSize().height >= 800) {
    assert(
      await dialog(p).locator('.modal-body').evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
      'The project dialog body fits at 800px',
    )
  }
}
try {
  const p = await login()
  await p.goto(url)
  await open(p)
  const form = dialog(p)
  const name = form.getByLabel('Project name', { exact: true })
  const projectType = form.getByLabel('Project type', { exact: true })
  const submit = form.getByRole('button', { name: 'Create project', exact: true })
  await name.and(p.locator(':focus')).waitFor()
  assert.equal(await form.getByRole('button', { name: 'Workspace', exact: true }).innerText(), 'Residential')
  assert(await submit.isDisabled())
  assert.equal(await form.locator('.project-code-line').count(), 0)
  assert.equal(await form.getByLabel('Invite client to approve', { exact: true }).count(), 0)
  assert.equal(await form.getByRole('button', { name: 'Client details' }).count(), 0)
  await fits(p)
  assert.equal(await form.getAttribute('aria-modal'), 'true')
  assert.equal(await form.evaluate((el) => getComputedStyle(el).borderRadius), '16px')
  const overlay = p.locator('.modal-overlay')
  assert(['rgba(28, 28, 30, 0.48)', 'color(srgb 0.109804 0.109804 0.117647 / 0.48)']
    .includes(await overlay.evaluate((el) => getComputedStyle(el).backgroundColor)))
  assert.equal(await overlay.evaluate((el) => getComputedStyle(el).backdropFilter), 'none')
  await p.waitForFunction(() => document.body.hasAttribute('data-scroll-locked'))

  await name.fill('Northgate Flagship')
  await form.locator('.project-code-pill').filter({ hasText: /^NGF3$/ }).waitFor()
  assert.equal(await projectType.innerText(), 'Interior design')
  await projectType.click()
  assert.deepEqual(await form.getByRole('option').evaluateAll((options) => options.map((option) => option.getAttribute('aria-label'))), [
    'Interior design', 'Architecture', 'Landscape design',
  ])
  const popup = form.locator('.select-popup')
  await popup.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
  const [triggerBox, popupBox] = await Promise.all([projectType.boundingBox(), popup.boundingBox()])
  assert(Math.abs(triggerBox.x - popupBox.x) <= 1)
  assert(popupBox.width >= triggerBox.width && popupBox.width <= 480)
  assert(Math.abs(popupBox.y - (triggerBox.y + triggerBox.height + 6)) <= 1)
  await form.getByRole('listbox', { name: 'Project type options' }).press('Escape')
  await projectType.and(p.locator(':focus')).waitFor()
  assert(await form.isVisible())
  await projectType.press('ArrowDown')
  const typeList = form.getByRole('listbox', { name: 'Project type options' })
  await typeList.press('End')
  await typeList.press('Home')
  await typeList.press('a')
  await typeList.press('Enter')
  assert.equal(await projectType.innerText(), 'Architecture')
  await form.getByText("Sets the brief's starting questions.", { exact: true }).waitFor()
  assert(await submit.isEnabled())
  const lead = form.getByRole('button', { name: 'Lead', exact: true })
  assert((await lead.innerText()).includes('(you)'))
  const workspacePicker = form.getByRole('button', { name: 'Workspace', exact: true })
  await workspacePicker.click()
  const commercial = form.getByRole('option', { name: 'Commercial', exact: true })
  await commercial.getByText('1 project', { exact: true }).waitFor()
  await form.getByRole('option', { name: 'Residential', exact: true }).getByText('Default', { exact: true }).waitFor()
  await commercial.click()
  await form.locator('.project-code-pill').filter({ hasText: /^NGF2$/ }).waitFor()
  assert.equal(await projectType.innerText(), 'Architecture')
  await workspacePicker.click()
  await form.getByRole('option', { name: 'Residential', exact: true }).click()
  await form.getByRole('button', { name: /Link an existing client/ }).click()
  await form.getByRole('combobox', { name: 'Search clients' }).waitFor()
  await form.getByRole('option', { name: 'New client', exact: true }).click()
  const newClient = p.getByRole('dialog', { name: 'New client', exact: true })
  await newClient.getByLabel('Company name').fill('Linked client test')
  await newClient.getByRole('button', { name: 'Create client', exact: true }).click()
  await form.getByRole('button', { name: 'Unlink Linked client test' }).waitFor()
  assert.equal(await name.inputValue(), 'Northgate Flagship')
  await fits(p)
  await form.getByRole('button', { name: 'Unlink Linked client test' }).click()
  await form.getByRole('button', { name: /Link an existing client/ }).click()
  await form.getByRole('combobox', { name: 'Search clients' }).fill('Linked client test')
  await form.getByRole('option', { name: 'Linked client test', exact: true }).click()
  await form.getByRole('button', { name: 'Unlink Linked client test' }).click()
  await form.getByRole('button', { name: 'Edit', exact: true }).click()
  const code = form.getByLabel('Project code', { exact: true })
  await code.fill('BAD!')
  await submit.click()
  await form.getByRole('alert').filter({ hasText: 'Use up to 16' }).waitFor()
  await code.fill('NGF')
  await lead.focus()
  await form.locator('.project-code-pill').filter({ hasText: /^NGF3$/ }).waitFor()
  await lead.click()
  const senior = form.getByRole('option', { name: 'Studio senior', exact: true })
  await senior.getByText('Member', { exact: true }).waitFor()
  await senior.click()
  await p.screenshot({ path: 'ops/.tmp/new-project-desktop.png' })

  const briefSave = '**/rpc/save_project_brief_with_approvers'
  await p.route(briefSave, (route) => route.fulfill({ status: 503, json: { message: 'Save unavailable' } }))
  await name.press('Enter')
  await form.getByRole('alert').filter({ hasText: 'Project created. The starting questions could not be saved.' }).waitFor()
  const readCreated = async () => ok(await service.from('projects')
    .select('id,workspace_id,code,client_company,client_contact_name,client_email,client_phone')
    .eq('workspace_id', a).eq('name', 'Northgate Flagship'))
  const created = await readCreated()
  assert.equal(created.length, 1)
  const id = created[0].id
  assert.deepEqual(created[0], {
    id, workspace_id: a, code: 'NGF3',
    client_company: null, client_contact_name: null, client_email: null, client_phone: null,
  })
  await p.unroute(briefSave)
  await form.getByRole('button', { name: 'Retry brief setup', exact: true }).click()
  await p.waitForURL((current) => current.pathname.endsWith(`/project/${id}/brief`))
  assert.equal((await readCreated()).length, 1)
  const brief = ok(await api.rpc('get_project_brief', { p_project_id: id })).brief
  assert.deepEqual(brief.document.disciplines, ['architecture'])
  assert(brief.document.fields.some((field) => field.id === 'architecture_site'))
  assert.deepEqual(brief.document.approverIds, [])
  await p.getByRole('button', { name: 'Add design scopes' }).click()
  await p.getByRole('checkbox', { name: 'Structural engineering', exact: true }).check()
  await p.getByRole('checkbox', { name: 'Building services (MEP)', exact: true }).check()
  await p.getByRole('region', { name: 'Design details', exact: true }).getByLabel('Structural design basis', { exact: true }).waitFor()
  await p.getByLabel('Existing services and capacity', { exact: true }).fill('Verify retained electrical capacity.')
  await p.getByRole('button', { name: 'Add design scopes' }).click()
  await p.getByText('Requirement examples', { exact: true }).click()
  const exampleTitle = 'Keep service routes and maintenance access clear of structure and joinery.'
  const saveExample = p.waitForResponse((response) =>
    response.url().endsWith('/rpc/save_project_brief_with_approvers') && response.ok() &&
    response.request().postDataJSON()?.p_document?.items?.some((item) => item.title === exampleTitle))
  await p.getByRole('button', { name: 'Add building services (mep) example to draft', exact: true }).click()
  await p.waitForFunction((title) => [...document.querySelectorAll('input')].some((input) => input.value === title), exampleTitle)
  await saveExample
  const withRequirement = ok(await api.rpc('get_project_brief', { p_project_id: id })).brief.document
  assert(withRequirement.items.some((item) => item.title === exampleTitle && item.acceptance.includes('access clearances')))
  assert(withRequirement.disciplines.includes('building_services'))
  assert(withRequirement.fields.some((field) => field.id === 'mep_existing' && field.answer === 'Verify retained electrical capacity.'))
  const participants = ok(await service.from('project_participants')
    .select('role,stakeholder_id,workspace_member:workspace_members(user_id)').eq('project_id', id))
  assert(participants.some((participant) => participant.role === 'lead' && participant.workspace_member?.user_id === f.people.senior.userId))
  assert(participants.every((participant) => participant.stakeholder_id === null))

  const requirements = new URL(p.url())
  requirements.pathname += '/requirements'
  await p.goto(requirements.toString())
  const draftRequirement = p.getByLabel('Add a requirement to Whole project')
  await draftRequirement.fill('Check the coordinated service openings')
  await draftRequirement.press('Enter')
  await p.getByRole('button', { name: /^Check the coordinated service openings/ }).click()
  const requirementDrawer = p.getByRole('dialog', { name: 'Requirement details', exact: true })
  await requirementDrawer.getByText('Check examples', { exact: true }).click()
  await requirementDrawer.getByText(/Structural engineering: Compare the opening schedule/).waitFor()
  await requirementDrawer.getByText(/Building services \(MEP\): Review the coordinated services drawings/).waitFor()
  await p.keyboard.press('Escape')

  ok(await api.rpc('save_organization_design_profile', {
    p_organization_id: org, p_disciplines: ['architecture'], p_expected_version: 0,
  }))
  await p.goto(`${base}/projects?org=${org}`)
  await open(p)
  assert.equal(await form.getByRole('button', { name: 'Workspace', exact: true }).innerText(), 'Residential')
  await projectType.getByText('Architecture', { exact: true }).waitFor()
  await name.fill('Unsaved project')
  await p.keyboard.press('Escape')
  const discard = p.getByRole('dialog', { name: 'Discard this project?', exact: true })
  await discard.getByRole('button', { name: 'Cancel', exact: true }).and(p.locator(':focus')).waitFor()
  await discard.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(await name.inputValue(), 'Unsaved project')
  await form.getByRole('button', { name: 'Close', exact: true }).click()
  await discard.getByRole('button', { name: 'Discard project', exact: true }).click()
  await form.waitFor({ state: 'hidden' })
  await p.getByRole('button', { name: 'New project', exact: true }).and(p.locator(':focus')).waitFor()

  const touch = await login(true)
  await touch.goto(`${base}/projects?org=${org}`)
  await open(touch)
  assert.equal(await dialog(touch).getByRole('button', { name: 'Workspace', exact: true }).innerText(), 'Residential')
  await fits(touch)
  await touch.screenshot({ path: 'ops/.tmp/new-project-ipad-landscape.png' })
  await touch.setViewportSize({ width: 768, height: 1024 })
  await fits(touch)
  await touch.screenshot({ path: 'ops/.tmp/new-project-ipad-portrait.png' })
  await touch.setViewportSize({ width: 1024, height: 500 })
  const touchForm = dialog(touch)
  const body = touchForm.locator('.modal-body')
  assert(await body.evaluate((el) => el.scrollHeight > el.clientHeight))
  assert(await touchForm.getByRole('button', { name: 'Create project', exact: true }).isVisible())
  await touch.keyboard.press('Escape')
  await touchForm.waitFor({ state: 'hidden' })
  await touch.setViewportSize({ width: 390, height: 844 })
  await open(touch)
  await touchForm.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
  const mobile = await touchForm.boundingBox()
  assert(Math.abs(mobile.width - 390) <= 1)
  assert(Math.abs(mobile.y + mobile.height - 844) <= 1)

  const solo = ok(await service.from('organizations')
    .insert({ name: 'Solo project dialog ' + stamp, slug: 'solo-project-dialog-' + stamp })
    .select('id').single()).id
  ok(await service.from('organization_members').insert({
    organization_id: solo, user_id: f.people.owner.userId, role: 'owner', status: 'active',
    activated_at: new Date().toISOString(),
  }))
  const soloWs = ok(await api.rpc('create_workspace_team', {
    p_organization_id: solo, p_name: 'Solo team',
    p_lead_user_id: f.people.owner.userId, p_member_user_ids: [],
  }))
  await p.goto(`${base}/projects?org=${solo}&workspace=${soloWs}`)
  await open(p)
  assert.equal(await form.getByLabel('Workspace', { exact: true }).count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS New project shell, scope and discipline defaults, code sequencing, template persistence and safe retry, Enter/Escape, discard and focus, desktop/iPad/mobile sizing')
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
