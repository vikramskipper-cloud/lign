// Local-only UI verification for item decisions, rework and dependency-limited activation.
import assert from 'node:assert/strict'
import {
  project,
  f,
  v,
  ok,
  owner,
  read,
  revision,
} from './brief-partial-agreement.mjs'
import { signInLocal } from './helpers/local-browser-auth.mjs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH,
})
const base = 'http://127.0.0.1:5179',
  url = `${base}/workspace/${f.wsA}/project/${project}/brief?step=agreement`,
  errors = []
async function login(person, width = 1440) {
  const context = await browser.newContext({
    viewport: { width, height: 1000 },
  })
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (u.hostname.endsWith('supabase.co'))
      return route.abort('blockedbyclient')
    return route.continue()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(45000)
  page.on('pageerror', (e) => errors.push(e.message))
  await signInLocal(page, base, person.email, f.password)
  await page.goto(url)
  return page
}
const agreements = (p) =>
  p.getByRole('region', { name: 'Item agreements', exact: true })
const row = (p, title) =>
  agreements(p)
    .locator('details')
    .filter({ has: p.locator(':scope > summary').filter({ hasText: title }) })
    .first()
try {
  const client = await login(v.people.client),
    team = await login(f.people.owner)
  await agreements(client)
    .getByRole('heading', { name: 'Agreement by requirement', exact: true })
    .waitFor()
  const a = row(client, 'Accepted independent need')
  await a.locator('summary').first().click()
  await a.getByRole('checkbox').check()
  await a.getByRole('button', { name: 'Agree item', exact: true }).click()
  await agreements(client)
    .getByRole('heading', { name: 'Partially agreed brief', exact: true })
    .waitFor()
  const b = row(client, 'Reworked need')
  await b.locator('summary').first().click()
  await b.getByRole('textbox').fill('Please rework the dimensions')
  await b
    .getByRole('button', { name: 'Request item changes', exact: true })
    .click()
  await agreements(client)
    .getByText('1 agreed · 1 changes requested · 1 pending.', { exact: false })
    .waitFor()
  await team.reload()
  const ta = row(team, 'Accepted independent need')
  await ta.locator('summary').first().click()
  await ta.getByText('Activate accepted requirement', { exact: true }).waitFor()
  await ta
    .getByRole('textbox')
    .fill(
      'Reviewed existing accepted proposal and design; retain their evidence',
    )
  await ta.getByRole('checkbox').check()
  await ta
    .getByRole('button', { name: 'Activate accepted item', exact: true })
    .click()
  await row(team, 'Accepted independent need')
    .locator('summary')
    .filter({ hasText: 'active' })
    .waitFor()
  // A stale review cannot silently activate or decide another item.
  const state = ok(
    await owner.rpc('get_brief_item_agreements', {
      p_project_id: project,
      p_revision_id: revision,
    }),
  )
  assert.equal(state.rows.find((r) => r.item.id === 'c').eligible, false)
  await agreements(client)
    .getByLabel('What remains to be reworked or reviewed?')
    .fill('Rework B and then review its dependent requirement')
  await agreements(client)
    .getByRole('button', {
      name: 'Send partial decisions for rework',
      exact: true,
    })
    .click()
  await agreements(client)
    .getByText('Working draft:', { exact: false })
    .waitFor()
  assert.equal((await read()).brief.status, 'draft')
  const mobile = await login(f.people.owner, 390)
  await agreements(mobile)
    .getByRole('heading', { name: 'Partially agreed brief', exact: true })
    .waitFor()
  assert(
    await mobile.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  )
  await mobile.screenshot({
    path: 'ops/.tmp/partial-brief-mobile.png',
    fullPage: true,
  })
  await mobile.locator('#brief-history').selectOption(revision)
  await agreements(mobile).waitFor({ state: 'hidden' })
  await mobile.locator('#brief-history').selectOption('')
  await agreements(mobile)
    .getByRole('heading', { name: 'Partially agreed brief', exact: true })
    .waitFor()
  console.log(
    'Verified client decisions, team activation, read-only history and mobile; opening designs',
  )
  await team.goto(`${base}/workspace/${f.wsA}/project/${project}/designs`)
  await team
    .getByRole('button', {
      name: /New design|Add asset|New asset|Create asset/,
    })
    .first()
    .click()
  await team
    .getByRole('dialog')
    .getByText('Accepted design scope', { exact: true })
    .waitFor()
  await team
    .getByLabel('Accepted proposal', { exact: true })
    .selectOption({ index: 1 })
  assert((await team.getByRole('dialog').getByRole('checkbox').count()) > 0)
  await team.screenshot({
    path: 'ops/.tmp/partial-design-desktop.png',
    fullPage: true,
  })
  await team.setViewportSize({ width: 390, height: 844 })
  assert(
    await team
      .getByRole('dialog')
      .evaluate(
        (el) => el.getBoundingClientRect().height <= innerHeight * 0.91,
      ),
  )
  await team.getByRole('dialog').getByRole('checkbox').first().check()
  await team
    .getByRole('dialog')
    .getByLabel('Name', { exact: false })
    .fill('Scoped browser design')
  await team
    .getByRole('dialog')
    .getByRole('button', { name: 'Create asset', exact: true })
    .click()
  await team.getByRole('dialog').waitFor({ state: 'hidden' })
  await team.getByText('Scoped browser design', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'PASS partial agreement browser client/team/mobile and scoped design dialog',
  )
} catch (e) {
  for (const c of browser.contexts())
    for (const p of c.pages()) {
      console.log('Browser failure page:', p.url())
      console.log((await p.locator('body').innerText()).slice(-5000))
    }
  throw e
} finally {
  await browser.close()
}
