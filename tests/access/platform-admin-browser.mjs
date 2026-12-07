// Local-only workflow. The browser never sends production mail.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { signInLocal } from './helpers/local-browser-auth.mjs'

const { createClient } = createRequire(
  new URL('../../app/package.json', import.meta.url),
)('@supabase/supabase-js')
const cfg = JSON.parse(
  readFileSync(new URL('../../ops/.tmp/access-local.json', import.meta.url)),
)
const fixture = JSON.parse(
  readFileSync(
    new URL('../../ops/.tmp/planning-fixture.json', import.meta.url),
  ),
)
const url = new URL(cfg.API_URL)
assert.equal(url.hostname, '127.0.0.1')
assert.equal(url.port, '58321')
const options = { auth: { persistSession: false, autoRefreshToken: false } }
const service = createClient(cfg.API_URL, cfg.SERVICE_ROLE_KEY, options)
const anonymous = createClient(cfg.API_URL, cfg.ANON_KEY, options)
const staff = createClient(cfg.API_URL, cfg.ANON_KEY, options)
const ok = ({ data, error }) => {
  assert.equal(error, null, error?.message)
  return data
}
const stamp = Date.now()
const staffEmail = 'platform-operator-' + stamp + '@example.test'
const applicantEmail = 'portal-applicant-' + stamp + '@example.test'
const invitedEmail = 'portal-owner-' + stamp + '@example.test'
const recipient = ok(
  await service.auth.admin.createUser({
    email: staffEmail,
    email_confirm: true,
    password: fixture.password,
  }),
).user
ok(await service.from('platform_admins').insert({ profile_id: recipient.id }))
ok(
  await staff.auth.signInWithPassword({
    email: staffEmail,
    password: fixture.password,
  }),
)
assert.equal(ok(await staff.rpc('lign_is_dedicated_platform_admin')), true)
assert.equal(
  (await staff.from('email_outbox').select('payload')).error?.code,
  '42501',
)
assert.equal(
  (
    await service
      .from('platform_admins')
      .insert({ profile_id: fixture.people.owner.userId })
  ).error?.code,
  '23514',
)
assert.equal(
  (
    await anonymous.rpc('invite_studio_owner', {
      p_name: 'Unavailable',
      p_email: invitedEmail,
      p_company: 'Invite studio',
    })
  ).error?.code,
  '42501',
)
ok(
  await anonymous.rpc('submit_access_request', {
    p_name: 'Public applicant ' + stamp,
    p_email: applicantEmail,
    p_phone: '+91 9000000000',
    p_company: 'Applicant studio',
    p_company_role: 'Founder',
    p_team_size: '1',
  }),
)
assert.equal(
  (
    await staff.rpc('invite_studio_owner', {
      p_name: 'Public applicant ' + stamp,
      p_email: applicantEmail,
      p_company: 'Applicant studio',
    })
  ).error?.code,
  'PT409',
)

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH,
})
const base = 'http://127.0.0.1:5179'
async function page() {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  })
  await context.route('**/*', (route) => {
    const target = new URL(route.request().url())
    if (target.hostname.endsWith('supabase.co')) return route.abort()
    if (target.pathname.endsWith('/functions/v1/send-emails')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"sent":1,"failed":0}',
      })
    }
    return route.continue()
  })
  return context.newPage()
}
try {
  const admin = await page()
  await admin.goto(base + '/admin')
  await admin.waitForURL(base + '/admin/sign-in')
  await admin.getByRole('heading', { name: 'LIGN Admin sign in' }).waitFor()
  await admin.getByLabel('Work email').fill(staffEmail)
  await admin.getByLabel('Password', { exact: true }).fill(fixture.password)
  await admin.getByRole('button', { name: 'Sign in', exact: true }).click()
  await admin.waitForURL(base + '/admin')
  await admin.getByRole('navigation', { name: 'LIGN admin sections' }).waitFor()
  assert.equal(
    await admin.getByRole('link', { name: 'Projects', exact: true }).count(),
    0,
  )
  const request = admin.getByRole('heading', {
    name: 'Public applicant ' + stamp,
    exact: true,
  })
  await request
    .locator('../..')
    .getByRole('button', { name: 'Approve', exact: true })
    .click()
  await request.waitFor({ state: 'hidden' })
  const applicant = ok(
    await service
      .from('access_requests')
      .select('status')
      .eq('email', applicantEmail)
      .single(),
  )
  assert.equal(applicant.status, 'approved')

  await admin
    .getByRole('button', { name: 'Invite studio owner', exact: true })
    .click()
  const invite = admin.getByRole('dialog', { name: 'Invite a studio owner' })
  await invite.getByLabel('Full name').fill('Invited owner ' + stamp)
  await invite.getByLabel('Work email').fill(invitedEmail)
  await invite.getByLabel('Studio name').fill('Invite studio')
  await invite.getByRole('button', { name: 'Send owner invitation' }).click()
  await invite.waitFor({ state: 'hidden' })
  await admin.getByRole('link', { name: 'Owner accounts' }).click()
  const row = admin.getByRole('row').filter({ hasText: invitedEmail })
  await row
    .getByText('Awaiting setup', { exact: true })
    .or(row.getByText('Email queued', { exact: true }))
    .waitFor()
  const direct = ok(
    await service
      .from('access_requests')
      .select('id, status, decided_by_profile_id')
      .eq('email', invitedEmail)
      .single(),
  )
  assert.equal(direct.status, 'approved')
  assert.equal(direct.decided_by_profile_id, recipient.id)
  assert.equal(
    ok(
      await staff.rpc('invite_studio_owner', {
        p_name: 'Invited owner ' + stamp,
        p_email: invitedEmail,
        p_company: 'Invite studio',
      }),
    ),
    direct.id,
  )
  assert.equal(
    (
      await service
        .from('email_outbox')
        .select('id')
        .eq('dedupe_key', 'access-decision:' + direct.id)
    ).data.length,
    1,
  )

  const customer = await page()
  await signInLocal(
    customer,
    base,
    fixture.people.owner.email,
    fixture.password,
  )
  await customer.goto(base + '/projects?org=' + fixture.orgId)
  await customer.getByRole('heading', { name: 'Projects', exact: true }).waitFor()
  await customer.getByRole('button', { name: 'Account menu' }).click()
  assert.equal(await customer.getByRole('link', { name: 'Access requests' }).count(), 0)
  await customer.keyboard.press('Escape')
  await customer.goto(base + '/access-requests')
  await customer.waitForURL(base + '/admin')
  await customer.getByRole('heading', { name: 'Platform admin access required' }).waitFor()
  await customer.goto(base + '/admin/owners')
  await customer
    .getByRole('heading', { name: 'Platform admin access required' })
    .waitFor()
  assert.equal(
    await customer.getByText(invitedEmail, { exact: true }).count(),
    0,
  )
  console.log(
    'PASS separate admin sign-in and chrome, request approvals, owner invitations, duplicate prevention and customer denial',
  )
} finally {
  await browser.close()
}
