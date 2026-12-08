// Verify startup while holding the initial module and a lazy route independently.
import assert from 'node:assert/strict'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH })
const base = 'http://127.0.0.1:5179'
const entryModule = /\/src\/main\.tsx(?:\?|$)/
const accessRoute = /\/src\/auth\/request-access\.route\.tsx(?:\?|$)/

async function context(options) {
  const session = await browser.newContext(options)
  await session.route('**/*', (route) => {
    const url = new URL(route.request().url())
    return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.continue() : route.abort()
  })
  return session
}

try {
  const session = await context()
  const page = await session.newPage()
  let releaseEntry, releaseRoute
  const entryHeld = new Promise((resolve) => { releaseEntry = resolve })
  const routeHeld = new Promise((resolve) => { releaseRoute = resolve })
  await page.route(entryModule, async (route) => { await entryHeld; await route.continue() })
  await page.route(accessRoute, async (route) => { await routeHeld; await route.continue() })
  await page.goto(base + '/request-access', { waitUntil: 'commit' })

  const startup = page.locator('.startup-content')
  await startup.waitFor({ state: 'attached' })
  assert.equal(await startup.evaluate((element) => getComputedStyle(element).animationName), 'startup-reveal')
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.startup-content')).opacity === '1')
  const initialPosition = await startup.boundingBox()
  releaseEntry()
  await page.locator('#boot-fallback').waitFor({ state: 'detached' })
  await page.getByRole('status').filter({ hasText: 'Loading LIGN…' }).waitFor()
  assert.deepEqual(await startup.boundingBox(), initialPosition)
  assert.equal(await startup.evaluate((element) => getComputedStyle(element).opacity), '1')
  releaseRoute()
  await startup.waitFor({ state: 'detached' })
  await page.getByRole('heading', { name: /request.*access/i }).waitFor()
  await page.goto(base + '/reset-password')
  await page.getByRole('heading', { name: 'Reset password', exact: true }).waitFor()

  const slow = await context({ reducedMotion: 'reduce' })
  const stalled = await slow.newPage()
  let releaseStall
  const stalledEntry = new Promise((resolve) => { releaseStall = resolve })
  await stalled.route(entryModule, async (route) => { await stalledEntry; await route.continue() })
  await stalled.goto(base + '/sign-in', { waitUntil: 'commit' })
  const progress = stalled.locator('.startup-progress')
  await progress.waitFor()
  assert.equal(await progress.evaluate((element) => getComputedStyle(element, '::after').animationName), 'none')
  await stalled.getByRole('status').filter({ hasText: 'Still loading LIGN…' }).waitFor({ timeout: 15_000 })
  await stalled.getByRole('button', { name: 'Reload', exact: true }).waitFor()
  releaseStall()
  await stalled.locator('.startup-screen').waitFor({ state: 'detached' })
  await stalled.getByRole('button', { name: 'Sign in', exact: true }).waitFor()

  const failed = await (await context()).newPage()
  await failed.route(entryModule, (route) => route.abort('failed'))
  await failed.goto(base + '/sign-in')
  await failed.getByRole('status').filter({ hasText: 'LIGN couldn’t start.' }).waitFor()
  await failed.getByRole('button', { name: 'Reload', exact: true }).waitFor()
  console.log('PASS delayed startup, static-to-React handoff, lazy route, reduced motion, slow connection, and failed script recovery')
} finally {
  await browser.close()
}
