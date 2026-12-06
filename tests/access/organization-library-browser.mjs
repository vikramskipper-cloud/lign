import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const f = JSON.parse(
    readFileSync(
      new URL('../../ops/.tmp/planning-fixture.json', import.meta.url),
    ),
  ),
  lib = JSON.parse(
    readFileSync(
      new URL('../../ops/.tmp/library-fixture.json', import.meta.url),
    ),
  ),
  base = 'http://127.0.0.1:5179'
assert.equal(new URL(base).hostname, '127.0.0.1')
const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH,
  }),
  contexts = [],
  errors = [],
  stamp = Date.now()
async function login(person) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  })
  contexts.push(context)
  const p = await context.newPage()
  p.setDefaultTimeout(20000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(base + '/sign-in')
  await p.getByLabel('Work email').fill(person.email)
  await p.getByLabel('Password', { exact: true }).fill(f.password)
  await p.getByRole('button', { name: 'Sign in', exact: true }).click()
  await p.waitForURL((u) => u.pathname !== '/sign-in')
  return p
}
try {
  const p = await login(f.people.owner)
  await p.goto(`${base}/org/${lib.org}/library`)
  await p.getByRole('heading', { name: 'Library', exact: true }).waitFor()
  assert.equal(
    await p
      .getByRole('navigation', { name: 'Main', exact: true })
      .getByRole('link', { name: 'Library', exact: true })
      .getAttribute('aria-current'),
    'page',
  )
  await p.getByRole('button', { name: '+ New collection', exact: true }).click()
  const create = p.getByRole('dialog')
  await create
    .getByLabel('Collection title', { exact: true })
    .fill(`Browser template ${stamp}`)
  await create
    .getByLabel('Collection category', { exact: true })
    .selectOption('templates_guides')
  await create
    .getByText('Description and tags (optional)', { exact: true })
    .click()
  await create
    .getByLabel('Description', { exact: true })
    .fill('Reusable material directions')
  await create
    .getByRole('button', { name: 'Continue to add content', exact: true })
    .click()
  await p
    .getByRole('heading', { name: `Browser template ${stamp}`, exact: true })
    .waitFor()
  const initialId = new URL(p.url()).searchParams.get('collection')
  await p.goto(
    `${base}/org/${lib.org}/library?collection=${initialId}&mode=working`,
  )
  await p.getByRole('button', { name: 'Add a link', exact: true }).click()
  const add = p.getByRole('dialog')
  await add
    .getByLabel('Item title', { exact: true })
    .fill('Browser natural oak')
  await add
    .getByLabel('Item details', { exact: true })
    .fill('Warm natural finish')
  await add
    .getByLabel('Source URL', { exact: true })
    .fill('https://example.com/oak')
  await add.getByRole('button', { name: 'Add item', exact: true }).click()
  await p
    .getByRole('heading', { name: 'Browser natural oak', exact: true })
    .waitFor()
  await p.getByRole('button', { name: 'Edit item', exact: true }).click()
  await add.getByLabel('Image or document', { exact: true }).setInputFiles({
    name: 'Oak.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    ),
  })
  let releaseUpload, uploadStarted
  const gate = new Promise((r) => (releaseUpload = r)),
    started = new Promise((r) => (uploadStarted = r))
  const uploadRoute = async (route) => {
    uploadStarted()
    await gate
    await route.continue()
  }
  await p.route('**/storage/v1/object/organization-library/**', uploadRoute)
  await add.getByRole('button', { name: 'Save item', exact: true }).click()
  await started
  await p
    .locator('nav a[href^="/workspaces"]')
    .first()
    .evaluate((el) => el.click())
  await p.getByRole('dialog', { name: 'Leave this page?', exact: true })
    .getByRole('button', { name: 'Cancel', exact: true }).click()
  assert(new URL(p.url()).pathname.endsWith('/library'))
  releaseUpload()
  await add.waitFor({ state: 'hidden' })
  await p
    .getByRole('heading', { name: 'Browser natural oak', exact: true })
    .waitFor()
  await p.unroute('**/storage/v1/object/organization-library/**', uploadRoute)
  await p.getByRole('img', { name: 'Oak.png', exact: true }).waitFor()
  const collection = new URL(p.url()).searchParams.get('collection')
  assert(collection)
  await p
    .getByRole('button', { name: 'Submit for review', exact: true })
    .click()
  await p
    .getByRole('button', { name: 'Approve & publish', exact: true })
    .click()
  await p
    .getByRole('button', { name: 'Start a revision', exact: true })
    .waitFor()
  await p.setViewportSize({ width: 390, height: 844 })
  assert(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  mkdirSync(new URL('../../ops/.tmp', import.meta.url), { recursive: true })
  await p.screenshot({
    path: new URL('../../ops/.tmp/library-mobile.png', import.meta.url)
      .pathname,
    fullPage: true,
  })
  await p.setViewportSize({ width: 1440, height: 1000 })
  await p.goto(
    `${base}/workspace/${lib.workspace}/project/${lib.project}/references`,
  )
  await p.getByText('Add from organisation library', { exact: true }).click()
  const form = p.locator('details').filter({
    has: p.getByText('Add from organisation library', { exact: true }),
  })
  await form
    .getByLabel('Find library collection')
    .fill(`Browser template ${stamp}`)
  await form.getByLabel('Collection to use').selectOption(collection)
  await form.getByLabel('Project board title').fill(`Library board ${stamp}`)
  await form
    .getByRole('button', { name: 'Use collection in project', exact: true })
    .click()
  await p
    .getByRole('heading', { name: `Library board ${stamp}`, exact: true })
    .waitFor()
  await p
    .getByRole('heading', { name: 'Browser natural oak', exact: true })
    .waitFor()
  await p.getByRole('img', { name: 'Oak.png', exact: true }).waitFor()
  await p
    .getByRole('button', { name: 'Share with client', exact: true })
    .click()
  await p
    .getByRole('button', { name: 'Copy client review link', exact: true })
    .waitFor()
  const board = new URL(p.url()).searchParams.get('board')
  assert(board)
  const client = await login(f.people.client)
  await client.goto(
    `${base}/workspace/${lib.workspace}/project/${lib.project}/references?board=${board}`,
  )
  await client
    .getByRole('heading', { name: 'Browser natural oak', exact: true })
    .waitFor()
  await client.getByRole('img', { name: 'Oak.png', exact: true }).waitFor()
  assert.equal(
    await client
      .getByRole('navigation', { name: 'Main', exact: true })
      .getByRole('link', { name: 'Library', exact: true })
      .count(),
    0,
  )
  assert.equal(
    await client
      .getByText('Add from organisation library', { exact: true })
      .count(),
    0,
  )
  await client.goto(`${base}/org/${lib.org}/library`)
  await client
    .getByRole('heading', { name: 'Library unavailable', exact: true })
    .waitFor()
  await p.goto(`${base}/org/${lib.org}/library?collection=${collection}`)
  await p.getByRole('button', { name: 'Start a revision', exact: true }).click()
  await p.getByRole('button', { name: 'Edit item', exact: true }).click()
  const edit = p.getByRole('dialog')
  await edit
    .getByLabel('Item title', { exact: true })
    .fill('Updated library original')
  await edit.getByRole('button', { name: 'Save item', exact: true }).click()
  await p
    .getByRole('heading', { name: 'Updated library original', exact: true })
    .waitFor()
  await p.goto(
    `${base}/workspace/${lib.workspace}/project/${lib.project}/references?board=${board}`,
  )
  await p
    .getByRole('heading', { name: 'Browser natural oak', exact: true })
    .waitFor()
  assert.equal(
    await p
      .getByRole('heading', { name: 'Updated library original', exact: true })
      .count(),
    0,
  )
  assert.deepEqual(errors, [])
  console.log(
    'PASS desktop/mobile shared library, create template, upload reference, import project, client image access, guest catalogue denial and independent source edits',
  )
} finally {
  for (const c of contexts) await c.close()
  await browser.close()
}
