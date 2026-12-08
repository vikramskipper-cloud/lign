import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { signInLocal } from './helpers/local-browser-auth.mjs'
const require = createRequire(
    new URL('../../app/package.json', import.meta.url),
  ),
  { createClient } = require('@supabase/supabase-js'),
  cfg = JSON.parse(
    readFileSync(new URL('../../ops/.tmp/access-local.json', import.meta.url)),
  ),
  f = JSON.parse(
    readFileSync(
      new URL('../../ops/.tmp/design-review-fixture.json', import.meta.url),
    ),
  )
assert.equal(new URL(cfg.API_URL).hostname, '127.0.0.1')
assert.equal(new URL(cfg.API_URL).port, '58321')
const service = createClient(cfg.API_URL, cfg.SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  }),
  ok = (r) => {
    assert.equal(r.error, null, r.error?.message)
    return r.data
  },
  base = 'http://127.0.0.1:5179',
  asset = `${base}/workspace/${f.workspace}/project/${f.project}/asset/${f.asset}`,
  path = asset + '/v/' + f.version
const { chromium } = await import(
    process.env.PLAYWRIGHT_MODULE ?? 'playwright'
  ),
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH,
  }),
  contexts = [],
  errors = []
async function login(person, ipad = false) {
  const c = await browser.newContext({
    viewport: ipad
      ? { width: 1024, height: 1366 }
      : { width: 1600, height: 1100 },
    hasTouch: ipad,
    acceptDownloads: true,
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
async function drawingPoint(page, verticalRatio = 0.4) {
  return page.locator('[data-review-scroll="pages"]').evaluate((scroller, ratio) => {
    const view = scroller.getBoundingClientRect()
    const x = Math.round(view.left + scroller.clientWidth / 2)
    const y = Math.round(view.top + scroller.clientHeight * ratio)
    const sheet = document.elementFromPoint(x, y)?.closest('[data-pdf-scale]')
    if (!sheet) throw new Error('Expected a sheet at the drawing centre')
    const rect = sheet.getBoundingClientRect()
    return {
      x, y,
      sheet: Number(sheet.parentElement.dataset.pdfPage),
      scale: Number(sheet.dataset.pdfScale),
      left: (x - rect.left) / rect.width,
      top: (y - rect.top) / rect.height,
    }
  }, verticalRatio)
}

async function assertZoomAnchor(page, point, larger) {
  await page.waitForFunction(({ point, larger }) => {
    const sheet = document.querySelector(`[data-pdf-page="${point.sheet}"] [data-pdf-scale]`)
    if (!sheet) return false
    const scale = Number(sheet.dataset.pdfScale)
    const rect = sheet.getBoundingClientRect()
    const scroller = sheet.closest('[data-review-scroll]')
    const horizontal = rect.left + rect.width * point.left - point.x
    const vertical = rect.top + rect.height * point.top - point.y
    const clampScroll = (value, max) => Math.max(0, Math.min(max, value))
    return (larger ? scale > point.scale : scale < point.scale) &&
      Math.abs(clampScroll(scroller.scrollLeft + horizontal, scroller.scrollWidth - scroller.clientWidth) - scroller.scrollLeft) <= 4 &&
      Math.abs(clampScroll(scroller.scrollTop + vertical, scroller.scrollHeight - scroller.clientHeight) - scroller.scrollTop) <= 4
  }, { point, larger })
}

async function verifyExport(page, includeInternal = false, studio = true, keepSize = false) {
  await page.getByRole('button', { name: 'Download', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Download with notes', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Download marked-up PDF', exact: true })
  if (studio) {
    assert(await dialog.getByRole('radio', { name: 'Shared notes only' }).isChecked())
    if (includeInternal) await dialog.getByRole('radio', { name: 'Include internal notes' }).check()
  } else {
    assert.equal(await dialog.getByText('Include internal notes', { exact: true }).count(), 0)
  }
  if (keepSize) await dialog.getByRole('radio', { name: 'Original sheet size', exact: true }).check()
  const pending = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download PDF', exact: true }).click()
  const download = await pending
  assert.match(download.suggestedFilename(), keepSize ? /review notes - original size\.pdf$/ : includeInternal ? /internal review notes\.pdf$/ : /shared review notes\.pdf$/)
  const { getDocument } = await import('../../app/node_modules/pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({
    data: new Uint8Array(readFileSync(await download.path())),
    standardFontDataUrl: new URL('../../app/node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname,
  })
  try {
    const document = await task.promise
    assert.equal(document.numPages, 3)
    const text = async (index) => (await (await document.getPage(index)).getTextContent()).items.map((item) => item.str).join(' ')
    if (keepSize) {
      const first = await document.getPage(1)
      const second = await document.getPage(2)
      const third = await document.getPage(3)
      assert.deepEqual(first.view, [0, 0, 600, 800])
      assert.deepEqual(second.view, [0, 0, 600, 800])
      assert.deepEqual(third.view, [0, 0, 600, 800])
      assert.equal(third.rotate, 90)
      const notes = async (pdfPage) => (await pdfPage.getAnnotations())
        .filter((annotation) => annotation.subtype === 'Text').map((annotation) => annotation.contentsObj?.str)
      assert((await notes(second)).some((note) => note?.includes('Increase the clear entrance width')))
      assert.equal((await notes(first)).some((note) => note?.includes('Internal cost and joinery note')), includeInternal)
      assert.equal((await notes(third)).some((note) => note?.includes('Redline the reception counter')), includeInternal)
      assert.doesNotMatch(await text(2), /Review notes/)
    } else {
      assert.match(await text(2), /Review notes.*Increase the clear entrance width/)
      assert.equal((await text(1)).includes('Internal cost and joinery note'), includeInternal)
      assert.equal((await text(3)).includes('Redline the reception counter'), includeInternal)
    }
  } finally {
    await task.destroy()
  }
}
async function saveMark(p, note) {
  const dialog = p.getByRole('dialog', {
    name: 'Add a review note',
    exact: true,
  })
  await dialog.getByLabel('Note', { exact: true }).fill(note)
  await dialog.getByRole('button', { name: 'Save note', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await p.getByText(note, { exact: true }).waitFor()
}
try {
  const lead = await login(f.lead)
  await lead.goto(path)
  const rail = lead.locator('.app-global-sidebar')
  const shell = lead.locator('.app-global-topbar')
  await shell.getByRole('button', { name: 'Switch project' }).waitFor()
  assert.equal(await rail.getAttribute('data-mode'), 'collapsed')
  await rail.getByRole('button', { name: 'Sidebar display' }).click()
  await lead.getByRole('menuitemradio', { name: 'Expanded', exact: true }).click()
  assert.equal(Math.round((await rail.boundingBox()).width), 56)
  await lead.goto(asset.split('/asset/')[0] + '/overview')
  await lead.waitForFunction(() => document.querySelector('.app-global-sidebar')?.getBoundingClientRect().width === 240)
  await lead.goto(path)
  await shell.getByRole('button', { name: 'Switch project' }).waitFor()
  assert.equal(Math.round((await rail.boundingBox()).width), 56)
  await lead
    .getByRole('navigation', { name: 'PDF pages', exact: true })
    .waitFor()
  await lead
    .getByRole('group', { name: 'PDF page 1', exact: true })
    .locator('canvas')
    .waitFor()
  assert.equal(await lead.locator('iframe').count(), 0)
  await lead.getByRole('button', { name: 'Revisions · V1', exact: true }).click()
  const revisionMenu = lead.getByRole('menu', { name: 'Revisions · V1', exact: true })
  await revisionMenu.waitFor()
  assert.equal(await revisionMenu.evaluate((menu) => getComputedStyle(menu).backgroundColor), 'rgb(255, 255, 255)')
  assert.equal(Math.round((await revisionMenu.boundingBox()).width), 440)
  await revisionMenu.getByRole('menuitem', { name: /V1.*First design/ }).waitFor()
  await lead.keyboard.press('Escape')
  await revisionMenu.waitFor({ state: 'hidden' })
  const firstCanvas = lead.getByRole('group', { name: 'PDF page 1', exact: true }).locator('canvas')
  const previousCanvas = await firstCanvas.elementHandle()
  await lead.getByRole('button', { name: 'Revisions · V1', exact: true }).click()
  await lead.getByRole('menuitem', { name: 'Revision history', exact: true }).click()
  const history = lead.getByRole('dialog', { name: 'Revision history', exact: true })
  await history.waitFor()
  assert.equal(await history.getAttribute('data-size'), 'lg')
  await lead.waitForFunction(() => document.activeElement?.getAttribute('role') === 'dialog')
  await history.getByRole('button', { name: 'Actions for V2', exact: true }).click()
  await history.getByRole('menuitem', { name: 'Open V2', exact: true }).waitFor()
  await lead.keyboard.press('Escape')
  await history.locator('.modal-footer').getByRole('button', { name: 'Close dialog', exact: true }).click()
  await history.waitFor({ state: 'hidden' })
  await lead.getByRole('button', { name: 'Design actions', exact: true }).click()
  await lead.getByRole('menuitem', { name: 'Reload document', exact: true }).click()
  await lead.waitForFunction((canvas) => !canvas.isConnected, previousCanvas)
  await firstCanvas.waitFor()
  await previousCanvas.dispose()
  await lead.getByRole('navigation', { name: 'PDF pages', exact: true }).waitFor()
  const toolbar = lead.getByRole('toolbar', { name: 'Drawing review tools', exact: true })
  await toolbar.getByRole('textbox', { name: 'Page number', exact: true }).waitFor()

  await verifyExport(lead)
  await verifyExport(lead, true)
  await verifyExport(lead, false, true, true)
  await verifyExport(lead, true, true, true)
  await lead.getByRole('button', { name: 'Sheets with open feedback', exact: true }).click()
  await lead.getByRole('menuitem', { name: /A-102.*open/ }).click()
  await lead.getByRole('button', { name: 'Go to sheet A-102 (page 2)', exact: true }).and(lead.locator('[aria-current="page"]')).waitFor()
  const nav = lead.getByRole('tablist', { name: 'Drawing panel sections', exact: true })
  assert.deepEqual(await nav.getByRole('tab').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('aria-label') || tab.textContent.trim())), ['Feedback', 'Requirements', 'Sign-off'])
  const feedback = lead.getByRole('tabpanel', { name: 'Feedback', exact: true })
  await feedback.getByRole('region', { name: /Page 2/ }).waitFor()
  const entrance = feedback.locator('[data-comment-thread]').filter({ hasText: 'Increase the clear entrance width' })
  await entrance.getByRole('button', { name: 'Edit assignment', exact: true }).click()
  const assignment = lead.getByRole('dialog', { name: /Assign fix for redline/ })
  await assignment.getByLabel('Due date (optional)', { exact: true }).fill('2027-01-17')
  await assignment.getByRole('button', { name: 'Save assignment', exact: true }).click()
  await assignment.waitFor({ state: 'hidden' })
  await entrance.getByText(/Due.*2027/).waitFor()
  await feedback.getByRole('button', { name: 'Unresolved', exact: true }).click()
  await lead.getByRole('menuitem', { name: 'Assigned fixes', exact: true }).click()
  assert.equal(await feedback.locator('[data-comment-thread]').count(), 1)
  await feedback.getByRole('button', { name: 'Assigned fixes', exact: true }).click()
  await lead.getByRole('menuitem', { name: 'Unresolved', exact: true }).click()
  await entrance.getByRole('button', { name: /Focus pin/ }).click()
  await lead.waitForURL((url) => url.searchParams.get('annotation') === f.shared)
  await nav.getByRole('tab', { name: 'Requirements', exact: true }).click()
  await lead.getByRole('region', { name: 'Requirements for V1', exact: true }).waitFor()
  await nav.getByRole('tab', { name: 'Sign-off', exact: true }).click()
  await lead.getByText('Internal review & sharing', { exact: true }).waitFor()
  await lead.getByRole('button', { name: 'Design actions', exact: true }).click()
  await lead.getByRole('menuitem', { name: 'Revision files', exact: true }).click()
  const filePanel = lead.getByRole('dialog', { name: 'Revision files', exact: true })
  await filePanel.getByRole('link', { name: 'Reception concept.svg', exact: true }).waitFor()
  await filePanel.locator('.modal-footer').getByRole('button', { name: 'Close dialog', exact: true }).click()
  await nav.getByRole('tab', { name: 'Feedback', exact: true }).click()

  const viewport = await lead
    .locator('[data-review-scroll=pages]')
    .evaluate((el) => ({
      height: el.clientHeight,
      total: el.scrollHeight,
      body: document.body.scrollHeight,
      screen: innerHeight,
      windowScroll: window.scrollY,
    }))
  assert(viewport.height > 150, JSON.stringify(viewport))
  assert(viewport.total > viewport.height)
  assert(viewport.body < viewport.screen + 10, JSON.stringify(viewport))
  assert.equal(viewport.windowScroll, 0)
  await lead.getByRole('button', { name: 'Go to sheet A-102 (page 2)', exact: true }).click()
  assert.equal(await lead.evaluate(() => window.scrollY), 0)
  await lead
    .getByRole('group', { name: 'PDF page 2', exact: true })
    .locator('canvas')
    .waitFor()
  await lead.getByRole('button', { name: 'Full screen', exact: true }).click()
  await lead.waitForFunction(() =>
    document.fullscreenElement?.classList.contains('design-review-workspace'),
  )
  await lead.locator('[data-review-gestures]').waitFor()
  await lead.getByRole('button', { name: 'Go to sheet A-102 (page 2)', exact: true }).click()
  const trackpadPoint = await drawingPoint(lead)
  await lead.mouse.move(trackpadPoint.x, trackpadPoint.y)
  await lead.keyboard.down('Control')
  await lead.mouse.wheel(0, -85)
  await lead.keyboard.up('Control')
  await assertZoomAnchor(lead, trackpadPoint, true)
  const zoomedPoint = await drawingPoint(lead)
  await lead.keyboard.down('Control')
  await lead.mouse.wheel(0, 45)
  await lead.keyboard.up('Control')
  await assertZoomAnchor(lead, zoomedPoint, false)
  await lead
    .getByRole('button', { name: 'Exit full screen', exact: true })
    .click()
  const toolbarPoint = await drawingPoint(lead, 0.5)
  await lead.getByRole('button', { name: 'Zoom', exact: true }).click()
  await lead.getByRole('menuitemcheckbox', { name: '150%', exact: true }).click()
  await assertZoomAnchor(lead, toolbarPoint, toolbarPoint.scale < 1.5)
  await lead
    .getByRole('button', { name: 'Rotate clockwise', exact: true })
    .click()
  const drawingScroll = lead.getByLabel('Scrollable PDF pages')
  const drawing = await drawingScroll.boundingBox()
  assert(drawing)
  await lead.mouse.move(drawing.x + drawing.width / 2, drawing.y + drawing.height / 2)
  await lead.mouse.wheel(200, 0)
  await lead.waitForFunction(() => {
    const scroller = document.querySelector('[data-review-scroll=pages]')
    return scroller && scroller.scrollLeft > 0
  })
  assert.equal(await lead.evaluate(() => window.scrollY), 0)
  await drawingScroll.evaluate((scroller) => { scroller.scrollLeft = 0 })
  await lead.getByRole('button', { name: 'Pin comment', exact: true }).click()
  const layer = lead
    .getByRole('group', { name: 'PDF page 2', exact: true })
    .locator('.review-markup-layer')
  await layer.scrollIntoViewIfNeeded()
  const box = await layer.boundingBox()
  await lead.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.35)
  await saveMark(lead, 'Browser rotation anchor')
  const comment = ok(
      await service
        .from('comments')
        .select('id,target_annotation_id')
        .eq('body', 'Browser rotation anchor')
        .eq('workspace_id', f.workspace)
        .single(),
    ),
    annotation = ok(
      await service
        .from('annotations')
        .select('*')
        .eq('id', comment.target_annotation_id)
        .single(),
    )
  assert.equal(annotation.page_number, 2)
  assert(
    Math.abs(annotation.position.x - 0.35) < 0.015,
    JSON.stringify(annotation.position),
  )
  assert(
    Math.abs(annotation.position.y - 0.75) < 0.015,
    JSON.stringify(annotation.position),
  )
  await lead.getByRole('button', { name: 'Zoom', exact: true }).click()
  await lead.getByRole('menuitemcheckbox', { name: 'Fit width', exact: true }).click()
  const target = lead.locator(`[data-mark-id="${annotation.id}"]`)
  await target.waitFor()
  const geometry = await target.evaluate((el) => {
    const a = el.getBoundingClientRect(),
      p = el.closest('.review-page').getBoundingClientRect()
    return {
      x: (a.x + a.width / 2 - p.x) / p.width,
      y: (a.y + a.height / 2 - p.y) / p.height,
    }
  })
  assert(Math.abs(geometry.x - 0.25) < 0.02, JSON.stringify(geometry))
  assert(Math.abs(geometry.y - 0.35) < 0.02, JSON.stringify(geometry))
  const thread = lead.locator(`[data-comment-thread="${comment.id}"]`)
  await thread
    .getByRole('button', { name: 'Thread actions', exact: true })
    .click()
  await lead
    .getByRole('menuitem', { name: 'Resolve thread', exact: true })
    .click()
  await lead.waitForFunction(
    (id) =>
      document
        .querySelector(`[data-mark-id="${id}"]`)
        ?.getAttribute('aria-label')
        ?.includes('resolved'),
    annotation.id,
  )
  await thread
    .getByRole('button', { name: 'Thread actions', exact: true })
    .click()
  await lead
    .getByRole('menuitem', { name: 'Reopen thread', exact: true })
    .click()
  await lead.waitForFunction(
    (id) =>
      document
        .querySelector(`[data-mark-id="${id}"]`)
        ?.getAttribute('aria-label')
        ?.endsWith('open'),
    annotation.id,
  )
  await lead.getByRole('tab', { name: /Reception concept\.svg/ }).click()
  await lead
    .getByRole('img', { name: 'Reception concept.svg', exact: true })
    .waitFor()
  await lead.getByRole('button', { name: 'Arrow', exact: true }).click()
  const image = await lead.locator('.review-page').boundingBox()
  await lead.mouse.move(
    image.x + image.width * 0.2,
    image.y + image.height * 0.3,
  )
  await lead.mouse.down()
  await lead.mouse.move(
    image.x + image.width * 0.65,
    image.y + image.height * 0.6,
    { steps: 6 },
  )
  await lead.mouse.up()
  await saveMark(lead, 'Browser image arrow')
  await lead.locator('[data-comment-thread]').filter({ hasText: 'Browser rotation anchor' })
    .getByRole('button', { name: /Focus pin/ }).click()
  await lead
    .getByRole('group', { name: /PDF page/ })
    .first()
    .waitFor()
  await lead
    .getByRole('button', { name: 'Compare versions', exact: true })
    .click()
  const compare = lead.getByRole('dialog', {
    name: 'Compare design versions',
    exact: true,
  })
  await compare
    .getByRole('region', { name: 'Earlier version' })
    .locator('canvas')
    .first()
    .waitFor()
  await compare
    .getByRole('region', { name: 'Later version' })
    .locator('canvas')
    .first()
    .waitFor()
  const earlier = compare.getByRole('region', { name: 'Earlier version' })
  const later = compare.getByRole('region', { name: 'Later version' })
  assert(await compare.getByLabel('Link sheets', { exact: true }).isChecked())
  await earlier.getByRole('button', { name: 'Go to sheet A-102 (page 2)', exact: true }).click()
  await later.getByRole('button', { name: 'Go to sheet A-102 (page 3)', exact: true }).and(later.locator('[aria-current="page"]')).waitFor()
  await compare.getByLabel('Overlay sheets', { exact: true }).check()
  await compare.getByText('Overlay requires sheets with the same size and orientation.', { exact: true }).waitFor()
  await earlier.getByRole('button', { name: 'Go to sheet A-101 (page 1)', exact: true }).click()
  const overlay = earlier.locator('.review-pdf-overlay')
  await overlay.locator('canvas').waitFor()
  await compare.getByRole('slider', { name: 'Revised sheet opacity' }).fill('72')
  assert.equal(await overlay.evaluate((element) => Number(element.style.opacity)), 0.72)
  await compare.getByLabel('Overlay sheets', { exact: true }).uncheck()
  await earlier.getByRole('button', { name: 'Zoom', exact: true }).click()
  await lead.getByRole('menuitemcheckbox', { name: '125%', exact: true }).click()
  assert.equal((await later.getByRole('button', { name: 'Zoom', exact: true }).textContent()).trim(), '125%')
  await later.getByRole('button', { name: 'Go to sheet A-103 (page 2)', exact: true }).click()
  await earlier.getByRole('button', { name: 'Go to sheet A-103 (page 3)', exact: true }).and(earlier.locator('[aria-current="page"]')).waitFor()
  await later.getByRole('combobox', { name: 'Later version', exact: true }).selectOption(f.future)
  await later.getByRole('button', { name: 'Go to page 1', exact: true }).waitFor()
  await compare.getByText(/No match for the displayed sheets/).waitFor()
  await compare.getByRole('button', { name: 'Match these sheets', exact: true }).click()
  await compare.getByText(/Matched.*Page 1/).waitFor()
  assert.equal(
    await compare.getByRole('button', { name: 'Pin comment', exact: true }).count(),
    0,
  )
  await compare.locator('.modal-close').click()
  await lead.goto(asset + '/v/' + f.future + '/file/' + f.futureLarge.file_id)
  await lead.getByRole('button', { name: 'Find in PDF', exact: true }).click()
  const search = lead.getByRole('region', { name: 'Search this PDF' })
  await search.getByRole('searchbox', { name: 'Search PDF text', exact: true }).fill('sheet 100')
  await search.getByRole('button', { name: 'Find', exact: true }).click()
  await search.getByRole('button', { name: /Page 100 · 1 match/ }).click()
  await search.getByText('1 match', { exact: true }).waitFor()
  await search.getByRole('button', { name: 'Close search', exact: true }).click()
  await lead
    .getByRole('group', { name: 'PDF page 100', exact: true })
    .locator('canvas')
    .waitFor()
  assert(
    (await lead.locator('.review-viewer canvas').count()) < 30,
    'A 120-page set must render only nearby canvases',
  )
  await lead.goto(asset + '/v/' + f.future + '/file/' + f.invalidPdf.file_id)
  await lead
    .getByText(
      'This PDF could not be opened. Check that the file is a valid PDF, or try downloading the original.',
      { exact: true },
    )
    .waitFor()
  await lead
    .getByRole('button', { name: 'Retry preview', exact: true })
    .waitFor()
  await lead.goto(asset + '/v/' + f.next + '?tab=feedback')
  await lead
    .getByRole('heading', {
      name: 'Feedback from earlier versions',
      exact: true,
    })
    .waitFor()
  await lead
    .getByText('Increase the clear entrance width', { exact: true })
    .waitFor()
  await lead
    .getByText('Addressed in v2 · awaiting verification', { exact: true })
    .first()
    .waitFor()
  await lead.getByRole('button', { name: 'Show', exact: true }).click()
  await lead.getByRole('menuitemcheckbox', { name: 'All feedback', exact: true }).click()
  const earlierFeedback = lead.getByRole('article').filter({ hasText: 'Increase the clear entrance width' })
  await earlierFeedback.getByRole('link', { name: /Open original feedback/ }).click()
  await lead.waitForURL((url) => url.searchParams.get('annotation') === f.shared)
  await lead.getByRole('button', { name: 'Feedback scope', exact: true }).click()
  assert(await lead.getByRole('menuitemcheckbox', { name: 'Earlier revisions', exact: true }).isDisabled())
  await lead.keyboard.press('Escape')
  await lead.getByRole('link', { name: 'Go to latest (V3)', exact: true }).waitFor()
  await lead.getByRole('link', { name: 'Back to V2 feedback', exact: true }).click()
  await lead.waitForURL((url) => url.pathname.endsWith(f.next) && url.searchParams.get('historyFilter') === 'all' && !url.searchParams.has('annotation'))
  await earlierFeedback.waitFor()
  await lead.goto(path + '?tab=feedback&feedback=earlier&annotation=missing')
  await lead.getByText('The linked feedback is no longer available on this revision.', { exact: true }).waitFor()
  await lead.getByRole('link', { name: 'Go to latest (V3)', exact: true }).click()
  await lead.waitForURL((url) => url.pathname.endsWith(f.future) && url.searchParams.get('feedback') === 'current' && !url.searchParams.has('annotation'))
  await lead.goto(asset + '/v/' + f.next + '?tab=feedback')
  await earlierFeedback.waitFor()
  await lead.screenshot({
    path: 'ops/.tmp/design-review-feedback-desktop.png',
    fullPage: true,
  })
  const client = await login(f.people.client, true)
  await client.goto(asset + '/v/' + f.next + '?tab=feedback')
  await client
    .getByRole('button', { name: 'Compare and verify V2', exact: true })
    .click()
  const verify = client.getByRole('dialog', {
    name: 'Verify the fix',
    exact: true,
  })
  const source = verify.getByRole('region', { name: 'Earlier version' })
  const revised = verify.getByRole('region', { name: 'Later version' })
  await verify.getByText(/Matched.*A-102/).waitFor()
  assert(await verify.evaluate((surface) => surface.clientHeight <= 760))
  assert(await verify.locator('.modal-footer').isVisible())
  await source.locator(`[data-mark-id="${f.shared}"]`).waitFor()
  await revised.getByRole('button', { name: 'Go to sheet A-102 (page 3)', exact: true }).and(revised.locator('[aria-current="page"]')).waitFor()
  await verify
    .getByLabel('Review note', { exact: true })
    .fill('Checked the revised drawing against the original comment')
  await verify
    .getByRole('button', { name: 'Save feedback update', exact: true })
    .click()
  await verify.waitFor({ state: 'hidden' })
  await client.getByRole('button', { name: 'Show', exact: true }).click()
  await client.getByRole('menuitemcheckbox', { name: 'All feedback', exact: true }).click()
  await client.getByText('Verified in v2', { exact: true }).waitFor()
  assert.equal(
    await client
      .getByText('Internal cost and joinery note', { exact: true })
      .count(),
    0,
  )
  await client.goto(path)
  await client
    .getByRole('navigation', { name: 'PDF pages', exact: true })
    .waitFor()
  await verifyExport(client, false, false)
  await verifyExport(client, false, false, true)
  await client.getByRole('button', { name: 'Show panel', exact: true }).click()
  const newestShared = client.getByRole('link', { name: 'Go to newest shared revision (V2)', exact: true })
  await newestShared.waitFor()
  assert(!(await newestShared.getAttribute('href')).includes(f.future))
  const clientNav = client.getByRole('tablist', { name: 'Drawing panel sections', exact: true })
  assert.deepEqual(await clientNav.getByRole('tab').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('aria-label') || tab.textContent.trim())), ['Feedback', 'Sign-off'])
  const clientFeedback = client.getByRole('tabpanel', { name: 'Feedback', exact: true })
  await clientFeedback.getByText('Increase the clear entrance width', { exact: true }).waitFor()
  assert.equal(await clientFeedback.getByText(/Internal cost|Due|Assign fix|Edit assignment/).count(), 0)
  await client
    .getByRole('button', { name: 'Hide panel', exact: true })
    .click()
  await client
    .getByRole('button', { name: 'Go to sheet A-103 (page 3)', exact: true })
    .click()
  await client
    .getByRole('group', { name: 'PDF page 3', exact: true })
    .locator('canvas')
    .waitFor()
  await client.screenshot({
    path: 'ops/.tmp/design-review-pdf-ipad.png',
    fullPage: true,
  })
  // Exercise the expanded-view fallback and real touch pointer capture.
  await client.locator('.design-review-workspace').evaluate((workspace) => {
    Object.defineProperty(workspace, 'requestFullscreen', { value: undefined })
  })
  await client.getByRole('button', { name: 'Full screen', exact: true }).click()
  await client.locator('[data-review-expanded="true"] [data-review-gestures]').waitFor()
  await client.getByRole('button', { name: 'Go to sheet A-102 (page 2)', exact: true }).click()
  await client.getByRole('button', { name: 'Pin comment', exact: true }).click()
  const touchPoint = await drawingPoint(client)
  const touch = await client.context().newCDPSession(client)
  const fingers = (spread) => [
    { x: touchPoint.x - spread, y: touchPoint.y, id: 1 },
    { x: touchPoint.x + spread, y: touchPoint.y, id: 2 },
  ]
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(55).slice(0, 1) })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(55) })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(95) })
  await assertZoomAnchor(client, touchPoint, true)
  const enlargedTouchPoint = await drawingPoint(client)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(76) })
  await assertZoomAnchor(client, enlargedTouchPoint, false)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  assert.equal(await client.getByRole('dialog', { name: 'Add a review note', exact: true }).count(), 0)
  await client.getByRole('button', { name: 'Select', exact: true }).click()
  const scroller = client.locator('[data-review-scroll="pages"]')
  const priorTop = await scroller.evaluate((element) => element.scrollTop)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...fingers(0)[0], y: touchPoint.y + 50 }] })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...fingers(0)[0], y: touchPoint.y - 70 }] })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  assert(await scroller.evaluate((element) => element.scrollTop) > priorTop + 50)
  await client.getByRole('button', { name: 'Next page', exact: true }).click()
  await client.getByRole('button', { name: 'Go to sheet A-103 (page 3)', exact: true }).and(client.locator('[aria-current="page"]')).waitFor()
  await client.getByRole('button', { name: 'Zoom', exact: true }).click()
  await client.getByRole('menuitemcheckbox', { name: 'Fit page', exact: true }).click()
  await client.getByRole('button', { name: 'Show panel', exact: true }).click()
  const pager = await client.locator('.review-pager').boundingBox()
  const panel = await client.getByRole('complementary', { name: 'Drawing panel', exact: true }).boundingBox()
  assert(pager && panel && pager.x + pager.width <= panel.x)
  await client.getByRole('button', { name: 'Hide panel', exact: true }).click()
  await client.getByRole('button', { name: 'Exit full screen', exact: true }).click()
  await touch.detach()

  await client
    .getByRole('button', { name: 'Compare versions', exact: true })
    .click()
  const dialog = client.getByRole('dialog', {
    name: 'Compare design versions',
    exact: true,
  })
  assert.equal(
    await dialog.getByRole('option', { name: /Private next draft/ }).count(),
    0,
  )
  await dialog.locator('.modal-close').click()
  await client.goto(asset + '/v/' + f.future)
  await client.getByText('Version not found', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'PASS desktop/iPad: anchored toolbar and gesture zoom, touch pan and markup isolation, PDF navigation, exports, comparison and private-version isolation',
  )
} catch (e) {
  for (let i = 0; i < contexts.length; i++) {
    const p = contexts[i].pages()[0]
    console.log(
      'Context',
      i,
      new URL(p.url()).pathname,
      (await p.locator('body').innerText()).slice(-3500),
    )
    await p.screenshot({
      path: `ops/.tmp/design-review-browser-error-${i}.png`,
      fullPage: true,
    })
  }
  throw e
} finally {
  await browser.close()
}
