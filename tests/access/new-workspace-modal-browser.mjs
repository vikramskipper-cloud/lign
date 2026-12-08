// Local-only workspace creation, title validation and invitation acceptance.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { owner, org, f, cfg, service, ok } from './workspace-settings.mjs'
import { signInLocal } from './helpers/local-browser-auth.mjs'

const require = createRequire(new URL('../../app/package.json', import.meta.url))
const { createClient } = require('@supabase/supabase-js')
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const base = 'http://127.0.0.1:5179'
const stamp = Date.now()
const email = 'workspace-invite-' + stamp + '@example.test'
const person = f.people.senior
ok(await service.from('organization_members').insert({ organization_id: org, user_id: person.userId, role: 'member', status: 'active' }))
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] })
  await context.route('**/*', (route) =>
    new URL(route.request().url()).hostname.endsWith('supabase.co') ? route.abort() : route.continue(),
  )
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  await signInLocal(page, base, f.people.owner.email, f.password)
  await page.goto(`${base}/settings/workspaces?org=${org}`)
  await page.getByRole('button', { name: 'New workspace', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'New workspace', exact: true })
  const name = dialog.getByLabel('Workspace name', { exact: true })
  const create = dialog.getByRole('button', { name: 'Create workspace', exact: true })
  const lead = dialog.getByRole('button', { name: /Lead .*\(you\)/ })
  await page.waitForFunction(() => document.activeElement?.id === 'nw-name')
  assert.equal(await name.getAttribute('autocomplete'), 'off')
  assert.equal(await name.getAttribute('maxlength'), '40')
  assert(await create.isDisabled())
  await name.fill('dEfaULt studio')
  await name.press('Tab')
  await dialog.getByText('A workspace called dEfaULt studio already exists', { exact: true }).waitFor()
  assert(await create.isDisabled())
  const workspaceName = 'Residential ' + stamp
  await name.fill(workspaceName)
  assert.equal(await dialog.locator('.workspace-create-name-tile').textContent(), 'R')
  await dialog.getByRole('button', { name: 'Select all', exact: true }).click()
  await dialog.getByRole('button', { name: 'Clear', exact: true }).click()
  assert.equal(await dialog.getByRole('checkbox', { name: 'Studio senior', exact: true }).isChecked(), false)
  await lead.click()
  await page.getByRole('menuitemradio', { name: 'Studio senior', exact: true }).click()
  const leadRow = dialog.locator('.workspace-team-row').filter({ hasText: 'Studio senior' })
  await leadRow.getByText('Lead', { exact: true }).waitFor()
  assert.equal(await leadRow.getByRole('checkbox').count(), 0)
  await leadRow.getByLabel('The lead is always included', { exact: true }).hover()
  await page.getByRole('tooltip').getByText('The lead is always included', { exact: true }).waitFor()

  await dialog.getByRole('button', { name: 'Invite someone new', exact: true }).click()
  const invite = page.getByRole('dialog', { name: 'Invite people', exact: true })
  await invite.getByRole('textbox', { name: 'Emails', exact: true }).fill(email)
  await invite.getByRole('button', { name: 'Send invites', exact: true }).click()
  await invite.getByRole('button', { name: 'Copy link', exact: true }).click()
  const token = await page.evaluate(async () => new URL(await navigator.clipboard.readText()).pathname.split('/').at(-1))
  await invite.getByRole('button', { name: 'Done', exact: true }).click()
  assert(await dialog.getByRole('checkbox', { name: email, exact: true }).isChecked())
  await dialog.getByText('2 selected', { exact: true }).waitFor()
  await create.click()
  await page.getByRole('button', { name: workspaceName, exact: true }).waitFor()
  assert.equal(new URL(page.url()).pathname, '/settings/workspaces')
  const switchButton = page.getByRole('button', { name: 'Switch to it', exact: true })
  await page.getByText('Workspace ' + workspaceName + ' created', { exact: true }).waitFor()
  await switchButton.click()
  await page.waitForURL((url) => url.pathname === '/projects' && !!url.searchParams.get('workspace'))

  const workspaceId = new URL(page.url()).searchParams.get('workspace')
  const activeLead = ok(await service.from('workspace_members').select('role')
    .eq('workspace_id', workspaceId).eq('user_id', person.userId).single())
  assert.equal(activeLead.role, 'admin')
  const invitation = ok(await service.from('organization_invitations').select('id,workspace_ids')
    .eq('organization_id', org).eq('email', email).single())
  assert.deepEqual(invitation.workspace_ids, [workspaceId])

  const user = ok(await service.auth.admin.createUser({ email, password: f.password, email_confirm: true })).user
  const invitee = createClient(cfg.API_URL, cfg.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  ok(await invitee.auth.signInWithPassword({ email, password: f.password }))
  ok(await invitee.rpc('accept_org_invitation', { p_token: token }))
  const membership = ok(await service.from('workspace_members').select('role,status')
    .eq('workspace_id', workspaceId).eq('user_id', user.id).single())
  assert.deepEqual(membership, { role: 'member', status: 'active' })
  const acceptedWorkspace = ok(await owner.rpc('create_workspace_with_invite_selection', {
    p_organization_id: org, p_name: 'Already accepted ' + stamp,
    p_lead_user_id: null, p_member_user_ids: [], p_invitation_ids: [invitation.id],
  }))
  assert.equal(ok(await service.from('workspace_members').select('status')
    .eq('workspace_id', acceptedWorkspace).eq('user_id', user.id).single()).status, 'active')
  assert.equal((await owner.rpc('create_workspace_with_invite_selection', {
    p_organization_id: org, p_name: workspaceName.toUpperCase(), p_lead_user_id: null, p_member_user_ids: [], p_invitation_ids: [],
  })).error?.code, '23505')
  console.log('PASS workspace name validation, lead chooser, invite selection, creation toast and membership after acceptance')
} finally {
  await browser.close()
}
