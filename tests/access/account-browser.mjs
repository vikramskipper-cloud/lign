// Local-only account with no workspace membership.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { signInLocal } from './helpers/local-browser-auth.mjs'

const require = createRequire(new URL('../../app/package.json', import.meta.url))
const { createClient } = require('@supabase/supabase-js')
const config = JSON.parse(readFileSync(new URL('../../ops/.tmp/access-local.json', import.meta.url)))
const api = new URL(config.API_URL)
assert(['127.0.0.1', 'localhost'].includes(api.hostname) && api.port === '58321')
const options = { auth: { persistSession: false, autoRefreshToken: false } }
const service = createClient(api.href, config.SERVICE_ROLE_KEY, options)
const email = `account-test-${randomUUID()}@example.test`
const password = randomUUID()
const { data, error } = await service.auth.admin.createUser({
  email,
  password,
  email_confirm: true,
  user_metadata: { display_name: 'Account Test', full_name: 'Test Person', avatar_url: 'https://example.test/avatar.png' },
})
assert.ifError(error)
const other = createClient(api.href, config.ANON_KEY, options)
assert.ifError((await other.auth.signInWithPassword({ email, password })).error)
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH })
const base = 'http://127.0.0.1:5179'
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  await context.route('**/*', (route) => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort())
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))

  await page.goto(base + '/account/security')
  await page.waitForURL((url) => url.pathname === '/sign-in' && url.searchParams.get('returnTo') === '/account/security')
  await signInLocal(page, base, email, password)
  await page.goto(base + '/account')
  await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor()
  const save = page.getByRole('button', { name: 'Save', exact: true })
  assert(await save.isDisabled())
  assert.equal(await page.locator('.app-global-sidebar [aria-current="page"]').count(), 0)

  await page.getByLabel('Full name').fill('Updated Person')
  await page.getByLabel('Display name').fill('Updated Display')
  await page.getByRole('button', { name: 'Remove photo' }).click()
  await save.click()
  await page.getByText('Profile saved.').waitFor()
  await page.reload()
  assert.equal(await page.getByLabel('Full name').inputValue(), 'Updated Person')
  assert.equal(await page.getByLabel('Display name').inputValue(), 'Updated Display')
  assert(await page.getByLabel('Email', { exact: true }).evaluate((input) => input.readOnly))
  const updated = await service.from('profiles').select('avatar_url').eq('id', data.user.id).single()
  assert.ifError(updated.error)
  assert.equal(updated.data.avatar_url, null)

  const avatar = page.getByRole('button', { name: 'Account menu' })
  await avatar.click()
  const menu = page.getByRole('menu')
  await menu.getByText('Updated Display', { exact: true }).waitFor()
  await menu.getByText(email, { exact: true }).waitFor()
  await menu.getByRole('menuitem', { name: 'Notification preferences' }).click()
  await page.waitForURL(base + '/account/notifications')
  await page.getByRole('rowheader', { name: 'Mentions' }).waitFor()
  await page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Preferences' }).click()
  const sidebarMode = page.getByRole('combobox', { name: 'Sidebar display' })
  await sidebarMode.selectOption('collapsed')
  await save.click()
  await page.locator('.app-global-sidebar[data-mode="collapsed"]').waitFor()
  await page.reload()
  assert.equal(await sidebarMode.inputValue(), 'collapsed')
  await page.getByRole('button', { name: /^Notifications,/ }).click()
  const drawer = page.getByRole('dialog', { name: 'Notifications' })
  await drawer.getByRole('link', { name: 'Notification preferences' }).click()
  await page.waitForURL(base + '/account/notifications')
  await drawer.waitFor({ state: 'hidden' })

  await page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Security' }).click()
  assert.equal(await page.getByRole('link', { name: 'Change password' }).getAttribute('href'), '/reset-password')
  await page.getByRole('button', { name: 'Sign out of all other sessions' }).click()
  await page.getByText('Other sessions signed out.').waitFor()
  assert((await other.auth.refreshSession()).error, 'The other session can no longer refresh')
  await page.getByRole('heading', { name: 'Security', exact: true }).waitFor()
  await avatar.click()
  await menu.getByRole('menuitem', { name: 'Sign out' }).click()
  await page.waitForURL(base + '/sign-in')
  assert.deepEqual(errors, [])
  console.log('Verified personal settings for a workspace-free account, profile persistence, both notification links, sidebar preferences and session actions.')
} finally {
  await browser.close()
}
