// Local-only People redesign: real RLS reads, inherited roles and existing invite/role RPCs.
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
    .insert({ name: 'People studio ' + stamp, slug: 'people-ui-' + stamp })
    .select('id')
    .single(),
).id
for (const [person, role] of [
  [f.people.owner, 'owner'],
  [f.people.senior, 'member'],
  [f.people.junior, 'member'],
  [f.people.reserve, 'member'],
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
const a = ok(
    await api.rpc('create_workspace_team', {
      p_organization_id: org,
      p_name: 'Residential',
      p_lead_user_id: f.people.senior.userId,
      p_member_user_ids: [f.people.junior.userId, f.people.reserve.userId],
    }),
  ),
  b = ok(
    await api.rpc('create_workspace_team', {
      p_organization_id: org,
      p_name: 'Commercial',
      p_lead_user_id: f.people.owner.userId,
      p_member_user_ids: [f.people.reserve.userId],
    }),
  )
const member = async (workspace, user) =>
  ok(
    await service
      .from('workspace_members')
      .select('id')
      .eq('workspace_id', workspace)
      .eq('user_id', user)
      .single(),
  ).id
const clientEmail = `client-${stamp}@example.test`
const one = ok(
  await api.rpc('create_project_with_client', {
    p_workspace_id: a,
    p_name: 'Courtyard House',
    p_code: 'CYA',
    p_lead_member_id: await member(a, f.people.junior.userId),
    p_client_email: clientEmail,
    p_client_company: 'Northgate retail',
  }),
)[0].out_project_id
const two = ok(
    await api.rpc('create_project_with_client', {
      p_workspace_id: a,
      p_name: 'Material Study',
      p_code: 'MST',
    }),
  )[0].out_project_id,
  secret = ok(
    await api.rpc('create_project_with_client', {
      p_workspace_id: b,
      p_name: 'Private Store',
      p_code: 'PRS',
    }),
  )[0].out_project_id
ok(
  await api.rpc('add_project_participant', {
    p_project_id: two,
    p_workspace_member_id: await member(a, f.people.reserve.userId),
    p_stakeholder_id: null,
    p_role: 'observer',
  }),
)
const firstInvite = ok(
  await api.rpc('invite_project_participant', {
    p_workspace_id: a,
    p_project_id: one,
    p_email: clientEmail,
    p_role: 'approver',
    p_display_name: 'Taylor Client',
    p_professional_label: 'Client',
    p_can_submit: false,
  }),
)[0]
const teamEmail = `team-${stamp}@example.test`,
  orgInvite = ok(
    await api.rpc('invite_org_member', {
      p_organization_id: org,
      p_email: teamEmail,
      p_role: 'member',
    }),
  )[0]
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
  url = `${base}/people?org=${org}`,
  row = (p, name) =>
    p
      .locator('.people-list-row')
      .filter({ has: p.locator('.people-name').filter({ hasText: name }) }),
  modal = (p, name) => p.getByRole('dialog', { name, exact: true })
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
try {
  const owner = await login(f.people.owner)
  await owner.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await owner.goto(url)
  await owner.getByRole('heading', { name: 'People', exact: true }).waitFor()
  await owner
    .getByRole('button', { name: 'Invite people', exact: true })
    .waitFor()
  assert.equal(
    await owner.getByRole('tab', { name: 'Team 4', exact: true }).count(),
    1,
  )
  assert.equal(
    await owner
      .getByRole('tab', { name: 'Clients & external 1', exact: true })
      .count(),
    1,
  )
  assert.equal(
    await owner.getByRole('tab', { name: 'Invited 2', exact: true }).count(),
    1,
  )
  assert.equal(await owner.locator('.people-list-row').count(), 4)
  assert.equal(await owner.getByLabel('Workspace', { exact: true }).count(), 0)
  const switcher = owner.getByRole('banner').getByRole('button', { name: 'Switch workspace' })
  await switcher.click()
  await owner.getByRole('menuitem', { name: 'Commercial', exact: true }).click()
  await owner.waitForURL((u) => u.pathname === '/people' && u.searchParams.get('workspace') === b)
  await row(owner, 'Studio junior').waitFor({ state: 'hidden' })
  await switcher.click()
  await owner.getByRole('menuitem', { name: 'All workspaces', exact: true }).click()
  await owner.waitForURL((u) => u.pathname === '/people' && !u.searchParams.has('workspace'))
  await row(owner, 'Studio junior').waitFor()
  await row(owner, 'Studio owner').getByRole('button', { name: '3 projects', exact: true }).click()
  await owner.waitForFunction(() => document.activeElement?.id === 'people-project-access-heading')
  await owner.locator('.people-panel').getByRole('button', { name: 'Close', exact: true }).click()
  await row(owner, 'Studio owner').locator('.people-name').click()
  await owner.locator('.people-panel').waitFor()
  assert.equal(await owner.locator('.people-panel').getAttribute('aria-modal'), 'true')
  assert.equal(await owner.locator('.people-panel').evaluate((el) => getComputedStyle(el).width), '420px')
  assert(
    await owner
      .locator('.people-panel')
      .getByRole('button', { name: 'Remove from studio', exact: true })
      .isDisabled(),
  )
  assert.equal(
    await owner
      .locator('.people-panel')
      .getByRole('link', { name: 'Private Store', exact: true })
      .count(),
    1,
  )
  await owner
    .locator('.people-panel')
    .getByRole('button', { name: 'What can each role do?', exact: true })
    .click()
  await modal(owner, 'What can each role do?')
    .getByRole('columnheader', { name: 'Abilities', exact: true })
    .waitFor()
  const roleGuide = modal(owner, 'What can each role do?')
  for (const role of ['Workspace Owner', 'Workspace Lead (Admin)', 'Delivery recipient']) {
    await roleGuide.getByRole('rowheader', { name: role, exact: true }).waitFor()
  }
  await roleGuide.getByRole('row', { name: /Contributor.*prepare client approval drafts/ }).waitFor()
  await modal(owner, 'What can each role do?')
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  await owner
    .locator('.people-panel')
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  await row(owner, 'Studio reserve').getByRole('button', { name: 'Change studio role for Studio reserve', exact: true }).click()
  await owner.getByRole('menuitem', { name: 'Admin', exact: true }).click()
  await row(owner, 'Studio reserve')
    .getByText('Admin', { exact: true })
    .waitFor()
  await row(owner, 'Studio reserve').getByRole('button', { name: 'Actions for Studio reserve', exact: true }).click()
  await owner.getByRole('menuitem', { name: 'Change role', exact: true }).click()
  await owner
    .locator('.people-panel')
    .getByLabel('Studio role', { exact: true })
    .selectOption('member')
  await row(owner, 'Studio reserve')
    .getByText('Member', { exact: true })
    .waitFor()
  await owner
    .locator('.people-panel')
    .getByRole('button', {
      name: 'Project role for Material Study',
      exact: true,
    })
    .click()
  await owner.getByRole('menuitem', { name: 'Reviewer', exact: true }).click()
  await owner
    .locator('.people-panel')
    .getByRole('button', {
      name: 'Project role for Material Study',
      exact: true,
    })
    .filter({ hasText: 'Reviewer' })
    .waitFor()
  assert.equal(
    ok(
      await service
        .from('project_participants')
        .select('role')
        .eq('project_id', two)
        .eq('workspace_member_id', await member(a, f.people.reserve.userId))
        .single(),
    ).role,
    'reviewer',
  )
  await owner
    .locator('.people-panel')
    .getByRole('button', { name: 'Add to a project', exact: true })
    .click()
  await modal(owner, 'Add to a project')
    .getByLabel('Project', { exact: true })
    .selectOption(one)
  await modal(owner, 'Add to a project')
    .getByLabel('Project role', { exact: true })
    .selectOption('contributor')
  await modal(owner, 'Add to a project')
    .getByRole('button', { name: 'Add to project', exact: true })
    .click()
  await owner
    .locator('.people-panel')
    .getByRole('link', { name: 'Courtyard House', exact: true })
    .waitFor()
  await owner
    .locator('.people-panel')
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  await owner
    .getByLabel('Search name, email or project', { exact: true })
    .fill('Private Store')
  assert.equal(await owner.locator('.people-list-row').count(), 1)
  await owner
    .getByLabel('Search name, email or project', { exact: true })
    .fill('')
  await owner.screenshot({ path: 'ops/.tmp/people-team-desktop.png' })
  await owner.getByRole('tab', { name: /Clients & external/ }).click()
  await row(owner, 'Taylor Client')
    .getByText('Approver', { exact: true })
    .waitFor()
  await row(owner, 'Taylor Client')
    .getByText('Northgate retail', { exact: true })
    .waitFor()
  await row(owner, 'Taylor Client').locator('.people-name').click()
  assert.equal(
    await owner
      .locator('.people-panel')
      .getByLabel('Studio role', { exact: true })
      .count(),
    0,
  )
  await owner
    .locator('.people-panel')
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  await owner.getByRole('tab', { name: /Invited/ }).click()
  const oldRow = row(owner, clientEmail)
  await oldRow.getByRole('button', { name: 'Actions for ' + clientEmail, exact: true }).click()
  assert.equal(await owner.getByRole('menuitem', { name: /^Copy invite link/ }).getAttribute('aria-disabled'), 'true')
  await owner.getByRole('menuitem', { name: 'Resend', exact: true }).click()
  await modal(owner, 'Resend invitation?')
    .getByRole('button', { name: 'Resend', exact: true })
    .click()
  await modal(owner, 'Replacement invitation ready').waitFor()
  await modal(owner, 'Replacement invitation ready')
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  assert.equal(
    ok(
      await service
        .from('invitations')
        .select('status')
        .eq('id', firstInvite.out_invitation_id)
        .single(),
    ).status,
    'revoked',
  )
  const replacement = ok(
    await service
      .from('invitations')
      .select('id')
      .eq('workspace_id', a)
      .eq('email', clientEmail)
      .eq('status', 'sent')
      .single(),
  )
  assert.notEqual(replacement.id, firstInvite.out_invitation_id)
  const teamRow = row(owner, teamEmail)
  await oldRow.getByRole('button', { name: 'Actions for ' + clientEmail, exact: true }).click()
  assert.notEqual(await owner.getByRole('menuitem', { name: 'Copy invite link', exact: true }).getAttribute('aria-disabled'), 'true')
  await owner.getByRole('menuitem', { name: 'Copy invite link', exact: true }).click()
  await owner.getByText('Invite link copied.', { exact: true }).waitFor()
  assert(await owner.evaluate(async () => new URL(await navigator.clipboard.readText()).pathname.startsWith('/invite/')))
  await teamRow.getByRole('button', { name: 'Actions for ' + teamEmail, exact: true }).click()
  await owner.getByRole('menuitem', { name: 'Revoke', exact: true }).click()
  await modal(owner, 'Revoke invitation?')
    .getByRole('button', { name: 'Revoke', exact: true })
    .click()
  await modal(owner, 'Revoke invitation?').waitFor({ state: 'hidden' })
  assert.equal(
    ok(
      await service
        .from('organization_invitations')
        .select('status')
        .eq('id', orgInvite.out_invitation_id)
        .single(),
    ).status,
    'revoked',
  )
  await owner
    .getByRole('button', { name: 'Invite people', exact: true })
    .click()
  const invite = modal(owner, 'Invite people'),
    newTeam = `new-team-${stamp}@example.test`
  const emails = invite.getByLabel('Emails', { exact: true })
  assert.equal(await emails.getAttribute('autocomplete'), 'off')
  await emails.fill('wrong-address')
  await emails.press('Space')
  await invite.getByRole('button', { name: 'Remove wrong-address' }).waitFor()
  assert(await invite.getByRole('button', { name: 'Send invite', exact: true }).isDisabled())
  await invite.getByRole('button', { name: 'Remove wrong-address' }).click()
  await emails.fill(f.people.owner.email)
  await emails.press(',')
  await invite.getByText(f.people.owner.email + ' is already in the studio', { exact: true }).waitFor()
  assert(await invite.getByRole('button', { name: 'Send invite', exact: true }).isDisabled())
  await emails.evaluate((input, email) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text', email + '; removed@example.test')
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, newTeam)
  await invite.getByRole('button', { name: 'Send 2 invites', exact: true }).waitFor()
  await invite.getByRole('button', { name: 'Remove removed@example.test', exact: true }).click()
  await invite.getByRole('radio', { name: 'Member', exact: true }).check()
  await invite.getByRole('button', { name: 'Add a message', exact: true }).click()
  const personalMessage = 'Welcome to the studio.\nWe are glad to have you.'
  await invite.getByLabel('Message', { exact: true }).fill(personalMessage)
  await invite.getByRole('button', { name: 'Send invite', exact: true }).click()
  await invite.getByRole('button', { name: 'Copy link', exact: true }).waitFor()
  await invite.getByRole('button', { name: 'Done', exact: true }).click()
  await owner.getByRole('button', { name: 'View invited', exact: true }).click()
  await row(owner, newTeam).waitFor()
  const queued = ok(await service.from('email_outbox').select('payload').eq('to_email', newTeam))
  assert.equal(queued.length, 1)
  assert.equal(queued[0].payload.invite_message, personalMessage)
  await owner
    .getByRole('button', { name: 'Invite people', exact: true })
    .click()
  const externalModal = modal(owner, 'Invite people'),
    newExternal = `consultant-${stamp}@example.test`
  await externalModal
    .getByRole('radio', { name: 'Client / external', exact: true })
    .check()
  await externalModal.getByLabel('Emails', { exact: true }).fill(newExternal)
  await externalModal.getByLabel('Emails', { exact: true }).press(',')
  assert(await externalModal.getByRole('button', { name: 'Send invite', exact: true }).isDisabled())
  await externalModal.getByRole('button', { name: 'Project', exact: true }).click()
  const searchProjects = owner.getByRole('combobox', { name: 'Search projects', exact: true })
  await searchProjects.fill('Courtyard')
  await searchProjects.press('ArrowDown')
  await searchProjects.press('Enter')
  await externalModal.getByRole('radio', { name: 'Reviewer', exact: true }).check()
  await externalModal.getByRole('button', { name: 'Add a message', exact: true }).click()
  await externalModal.getByLabel('Message', { exact: true }).fill('Please review the courtyard.')
  await externalModal
    .getByRole('button', { name: 'Send invite', exact: true })
    .click()
  await externalModal.getByRole('button', { name: 'Done', exact: true }).click()
  assert.equal(
    ok(
      await service
        .from('project_participants')
        .select(
          'role,stakeholder:stakeholders!project_participants_stakeholder_fk(email)',
        )
        .eq('project_id', one)
        .not('stakeholder_id', 'is', null),
    ).some(
      (p) => p.stakeholder?.email === newExternal && p.role === 'reviewer',
    ),
    true,
  )
  await owner.getByRole('tab', { name: /Clients & external/ }).click()
  const externalActions = row(owner, newExternal).getByRole('button', { name: /^Actions for / })
  await externalActions.click()
  await owner.getByRole('menuitem', { name: 'Remove from project', exact: true }).click()
  await owner.locator('.people-panel').getByRole('button', { name: 'Remove from project', exact: true }).click()
  const removeExternal = owner.getByRole('dialog', { name: 'Remove this person’s access to Courtyard House?' })
  await removeExternal.getByRole('button', { name: 'Remove project role', exact: true }).click()
  await owner.locator('.people-panel').getByText('No project assignments.', { exact: true }).waitFor()
  await owner.locator('.people-panel').getByRole('button', { name: 'Close', exact: true }).click()
  await owner.goto(`${base}/settings/members?org=${org}`)
  await owner.waitForURL((u) => u.pathname === '/people')
  await owner.goto(`${base}/settings/organisation?org=${org}`)
  assert.equal(
    await owner
      .getByRole('navigation', { name: 'Settings', exact: true })
      .getByRole('link', { name: 'Members', exact: true })
      .count(),
    0,
  )
  await owner.goto(`${base}/org/${org}/people`)
  await owner.waitForURL((u) => u.pathname === '/people')
  const lead = await login(f.people.junior)
  await lead.goto(url)
  await lead
    .getByRole('button', { name: 'Invite people', exact: true })
    .click()
  const leadInvite = modal(lead, 'Invite people')
  assert(
    await leadInvite
      .getByRole('radio', { name: 'Team member', exact: true })
      .isDisabled(),
  )
  await leadInvite.getByRole('button', { name: 'Project', exact: true }).click()
  assert.equal(await lead.getByRole('option', { name: /Private Store/ }).count(), 0)
  await lead.getByRole('option', { name: /Courtyard House/ }).click()
  assert.equal(await leadInvite.getByRole('radio', { name: 'Observer', exact: true }).count(), 0)
  const leadExternal = `lead-client-${stamp}@example.test`
  await leadInvite.getByLabel('Emails', { exact: true }).fill(leadExternal)
  await leadInvite
    .getByRole('button', { name: 'Send invite', exact: true })
    .click()
  await leadInvite.getByRole('button', { name: 'Done', exact: true }).click()
  assert.equal(
    ok(
      await service
        .from('stakeholders')
        .select('id')
        .eq('workspace_id', a)
        .eq('email', leadExternal),
    ).length,
    1,
  )
  const viewer = await login(f.people.reserve, true)
  await viewer.goto(url)
  await viewer.getByRole('heading', { name: 'People', exact: true }).waitFor()
  assert.equal(
    await viewer
      .getByRole('button', { name: 'Invite people', exact: true })
      .count(),
    0,
  )
  await row(viewer, 'Studio owner').locator('.people-name').click()
  await viewer.locator('.people-panel').waitFor()
  assert.equal(
    await viewer
      .locator('.people-panel')
      .getByLabel('Studio role', { exact: true })
      .count(),
    0,
  )
  assert.equal(
    await viewer
      .locator('.people-panel')
      .getByRole('button', { name: /Project role for/ })
      .count(),
    0,
  )
  assert(
    await viewer
      .locator('.people-panel')
      .getByRole('button', { name: 'Remove from studio', exact: true })
      .isDisabled(),
  )
  await viewer.locator('.people-panel').evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
  const box = await viewer.locator('.people-panel').boundingBox()
  assert.equal(Math.round(box.width), 420)
  assert(box.x >= 0 && box.x + box.width <= 768 + 1)
  await viewer.screenshot({ path: 'ops/.tmp/people-panel-ipad.png' })
  await viewer.keyboard.press('Escape')
  await viewer.locator('.people-panel').waitFor({ state: 'hidden' })
  await viewer.waitForFunction(
    (id) => document.activeElement?.id === 'people-person-' + id,
    f.people.owner.userId,
  )
  assert(
    await viewer.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  )
  await viewer.setViewportSize({ width: 700, height: 1024 })
  assert.equal(await viewer.getByRole('columnheader', { name: 'Studio role', exact: true }).isVisible(), false)
  assert(await viewer.locator('.people-list-card').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  assert.deepEqual(errors, [])
  console.log(
    'PASS People tables, inherited roles, last-owner protection, role/access edits, team/external invitations, reissue/revoke, project-lead limits, member read-only access, settings redirect and desktop/iPad panels',
  )
} catch (e) {
  for (const c of contexts)
    for (const p of c.pages()) {
      console.log(p.url(), (await p.locator('body').innerText()).slice(-5500))
      await p.screenshot({
        path: 'ops/.tmp/people-ui-failure-' + contexts.indexOf(c) + '.png',
      })
    }
  throw e
} finally {
  await browser.close()
}
