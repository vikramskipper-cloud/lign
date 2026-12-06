// Local-only UI journey using the existing collection/item/review/storage APIs.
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
const options = { auth: { persistSession: false, autoRefreshToken: false } },
  service = createClient(cfg.API_URL, cfg.SERVICE_ROLE_KEY, options),
  authorApi = createClient(cfg.API_URL, cfg.ANON_KEY, options),
  adminApi = createClient(cfg.API_URL, cfg.ANON_KEY, options),
  memberApi = createClient(cfg.API_URL, cfg.ANON_KEY, options),
  ok = (r) => {
    assert.equal(r.error, null, r.error?.message)
    return r.data
  },
  stamp = Date.now()
for (const [client, person] of [
  [authorApi, f.people.reserve],
  [adminApi, f.people.owner],
  [memberApi, f.people.senior],
])
  ok(
    await client.auth.signInWithPassword({
      email: person.email,
      password: f.password,
    }),
  )
const org = ok(
  await service
    .from('organizations')
    .insert({ name: 'Library UI ' + stamp, slug: 'library-ui-' + stamp })
    .select('id')
    .single(),
).id
for (const [person, role] of [
  [f.people.reserve, 'member'],
  [f.people.owner, 'owner'],
  [f.people.senior, 'member'],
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
// Place the admin's own draft beyond the first catalog page to verify personal filtering before pagination.
ok(
  await service.from('library_collections').insert(
    Array.from({ length: 25 }, (_, i) => ({
      organization_id: org,
      created_by: f.people.reserve.userId,
      title: 'A private draft ' + i,
      kind: 'inspiration',
    })),
  ),
)
const own = ok(
  await adminApi.rpc('save_library_draft', {
    p_organization_id: org,
    p_title: 'Z admin personal draft',
    p_kind: 'templates_guides',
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
  url = `${base}/library?org=${org}`,
  dialog = (p) => p.getByRole('dialog')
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
  p.setDefaultTimeout(30000)
  p.on('pageerror', (e) => errors.push(e.message))
  await signInLocal(p, base, person.email, f.password)
  return p
}
async function getCollection() {
  return ok(
    await authorApi.rpc('get_organization_library', { p_organization_id: org }),
  ).collections.find((c) => c.title === title)
}
const title = 'Useful timber finishes ' + stamp
try {
  const admin = await login(f.people.owner)
  await admin.goto(url)
  await admin.getByRole('tab', { name: 'My drafts 1', exact: true }).click()
  await admin
    .getByRole('link', { name: 'Open Z admin personal draft', exact: true })
    .waitFor()
  assert.equal(await admin.locator('.library-card').count(), 1)
  const author = await login(f.people.reserve)
  await author.goto(url)
  assert.equal(await author.getByRole('tab', { name: /To review/ }).count(), 0)
  await author
    .getByRole('button', { name: '+ New collection', exact: true })
    .click()
  await dialog(author).getByLabel('Title', { exact: true }).waitFor()
  assert(
    await dialog(author)
      .getByLabel('Title', { exact: true })
      .evaluate((el) => el === document.activeElement),
  )
  assert(
    await dialog(author)
      .getByRole('button', { name: 'Create collection', exact: true })
      .isDisabled(),
  )
  await dialog(author).getByLabel('Title', { exact: true }).fill(title)
  assert(
    await dialog(author)
      .getByRole('button', { name: 'Create collection', exact: true })
      .isDisabled(),
  )
  await dialog(author)
    .getByRole('radio', { name: /Materials & products/ })
    .check()
  await author.screenshot({ path: 'ops/.tmp/library-new-desktop.png' })
  await author.keyboard.press('Tab')
  assert(
    await dialog(author).evaluate((el) => el.contains(document.activeElement)),
  )
  await dialog(author)
    .getByRole('button', { name: 'Create collection', exact: true })
    .click()
  await author.getByRole('heading', { name: title, exact: true }).waitFor()
  const collection = await getCollection()
  assert.equal(collection.status, 'draft')
  assert.equal(collection.itemCount, 0)
  assert(
    await author
      .getByRole('button', { name: 'Submit for review', exact: true })
      .isDisabled(),
  )
  assert.equal(await author.locator('.library-items').count(), 0)
  assert(
    !/step|example|finish later|check & submit/i.test(
      await author.locator('.library-page').innerText(),
    ),
  )
  await author
    .getByRole('button', { name: 'Write a note', exact: true })
    .click()
  await dialog(author).getByLabel('Title', { exact: true }).fill('Timber care')
  await dialog(author)
    .getByLabel('Notes', { exact: true })
    .fill('Use in dry interior zones.')
  await dialog(author)
    .getByRole('button', { name: 'Add note', exact: true })
    .click()
  await author
    .getByRole('button', { name: 'Edit Timber care', exact: true })
    .waitFor()
  await author
    .getByRole('button', { name: 'Edit Timber care', exact: true })
    .click()
  await dialog(author)
    .getByLabel('Title', { exact: true })
    .fill('Timber care guide')
  await dialog(author)
    .getByLabel('Notes', { exact: true })
    .fill('Use in dry interior zones. Protect from standing water.')
  await dialog(author)
    .getByRole('status')
    .filter({ hasText: '✓ Saved' })
    .waitFor()
  await dialog(author)
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  await author
    .getByRole('button', { name: 'Edit Timber care guide', exact: true })
    .waitFor()
  await author
    .getByRole('button', { name: 'Collection settings', exact: true })
    .click()
  await author
    .getByRole('menuitem', { name: 'Description & tags', exact: true })
    .click()
  await dialog(author)
    .getByLabel('Description', { exact: true })
    .fill('Finish guidance for residential projects.')
  await dialog(author)
    .getByRole('button', { name: '+ timber', exact: true })
    .click()
  await dialog(author)
    .getByRole('status')
    .filter({ hasText: '✓ Saved' })
    .waitFor()
  await dialog(author)
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGrsAAAAASUVORK5CYII=',
    'base64',
  )
  await author.getByLabel('Choose files', { exact: true }).setInputFiles({
    name: 'Timber swatch.png',
    mimeType: 'image/png',
    buffer: png,
  })
  await author
    .getByRole('button', { name: 'Edit Timber swatch', exact: true })
    .waitFor()
  await author.getByRole('heading', { name: '2 items', exact: true }).waitFor()
  assert.equal((await getCollection()).itemCount, 2)
  await author.getByRole('button', { name: 'Add a link', exact: true }).click()
  await dialog(author)
    .getByLabel('Title', { exact: true })
    .fill('Supplier catalog')
  await dialog(author)
    .getByLabel('Source link', { exact: true })
    .fill('https://supplier.example/catalog')
  await dialog(author)
    .getByRole('button', { name: 'Add link', exact: true })
    .click()
  await author
    .getByRole('button', { name: 'Edit Supplier catalog', exact: true })
    .waitFor()
  // The page gutter accepts file drops as well as the explicit drop zone.
  await author.locator('.app-main').dispatchEvent('drop', {
    dataTransfer: await author.evaluateHandle(() => {
      const data = new DataTransfer()
      data.items.add(
        new File(['Care guide'], 'Cleaning guide.txt', { type: 'text/plain' }),
      )
      return data
    }),
  })
  await author
    .getByRole('button', { name: 'Edit Cleaning guide', exact: true })
    .waitFor()
  await author.screenshot({ path: 'ops/.tmp/library-draft-desktop.png' })
  await author
    .getByRole('button', { name: 'Submit for review', exact: true })
    .click()
  await dialog(author)
    .getByLabel('Note for reviewer', { exact: true })
    .fill('Please check suitable uses.')
  await dialog(author)
    .getByRole('button', { name: 'Submit for review', exact: true })
    .click()
  await author.getByRole('button', { name: 'Withdraw', exact: true }).waitFor()
  assert.equal(await author.locator('.library-dropzone').count(), 0)
  assert.equal((await getCollection()).status, 'in_review')
  assert.equal(
    ok(
      await service
        .from('library_review_events')
        .select('note')
        .eq('collection_id', collection.id)
        .eq('action', 'submit')
        .single(),
    ).note,
    'Please check suitable uses.',
  )
  await author.getByRole('button', { name: 'Withdraw', exact: true }).click()
  await author
    .getByRole('button', { name: 'Browse files', exact: true })
    .waitFor()
  await author
    .getByRole('button', { name: 'Submit for review', exact: true })
    .click()
  await dialog(author)
    .getByRole('button', { name: 'Submit for review', exact: true })
    .click()
  await author.getByRole('button', { name: 'Withdraw', exact: true }).waitFor()
  await admin.goto(url)
  await admin.getByRole('tab', { name: /To review/ }).click()
  await admin.getByRole('link', { name: 'Open ' + title, exact: true }).click()
  await admin
    .getByLabel('Review feedback', { exact: true })
    .fill('Add cleaning instructions.')
  await admin
    .getByRole('button', { name: 'Request changes', exact: true })
    .click()
  await admin
    .getByText('Changes requested · Add cleaning instructions.', {
      exact: true,
    })
    .waitFor()
  await author.reload()
  await author
    .getByRole('button', { name: 'Browse files', exact: true })
    .waitFor()
  await author
    .getByRole('button', { name: 'Submit for review', exact: true })
    .click()
  await dialog(author)
    .getByRole('button', { name: 'Submit for review', exact: true })
    .click()
  await author.getByRole('button', { name: 'Withdraw', exact: true }).waitFor()
  await admin.reload()
  await admin
    .getByRole('button', { name: 'Approve & publish', exact: true })
    .click()
  await admin
    .getByRole('button', { name: 'Collection settings', exact: true })
    .waitFor()
  const member = await login(f.people.senior, true)
  await member.goto(url)
  await member
    .getByRole('link', { name: 'Open ' + title, exact: true })
    .waitFor()
  assert.equal(
    await member
      .getByRole('link', { name: 'Open ' + title, exact: true })
      .locator('img')
      .count(),
    1,
  )
  await member.getByRole('button', { name: 'timber', exact: true }).click()
  assert.equal(new URL(member.url()).searchParams.get('tag'), 'timber')
  await member.reload()
  await member
    .getByLabel('Search collections, files, tags', { exact: true })
    .fill('Timber swatch.png')
  await member
    .getByRole('link', { name: 'Open ' + title, exact: true })
    .waitFor()
  await member
    .getByLabel('Search collections, files, tags', { exact: true })
    .fill('')
  await member.getByRole('link', { name: 'Open ' + title, exact: true }).click()
  assert.equal(
    await member
      .getByRole('button', { name: 'Submit for review', exact: true })
      .count(),
    0,
  )
  assert.equal(
    await member
      .getByRole('button', { name: 'Collection settings', exact: true })
      .count(),
    0,
  )
  assert(
    await member
      .locator('.library-meta')
      .innerText()
      .then((t) => t.includes('Published')),
  )
  await member
    .getByRole('button', { name: 'View Timber care guide', exact: true })
    .click()
  await dialog(member)
    .getByText('Use in dry interior zones. Protect from standing water.', {
      exact: true,
    })
    .waitFor()
  await dialog(member)
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  assert(
    await member.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  )
  await member.screenshot({ path: 'ops/.tmp/library-published-ipad.png' })
  await member.setViewportSize({ width: 1024, height: 768 })
  assert(
    await member.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  )
  await admin
    .getByRole('button', { name: 'Collection settings', exact: true })
    .click()
  await admin.getByRole('menuitem', { name: 'Edit', exact: true }).click()
  await admin
    .getByRole('button', { name: 'Browse files', exact: true })
    .waitFor()
  assert.equal((await getCollection()).status, 'draft')
  const publishedItems = ok(
    await memberApi.rpc('get_library_items', {
      p_collection_id: collection.id,
    }),
  )
  assert.equal(publishedItems.length, 4)
  await admin
    .getByRole('button', { name: 'Actions for Supplier catalog', exact: true })
    .click()
  await admin.getByRole('menuitem', { name: 'Remove', exact: true }).click()
  await dialog(admin)
    .getByRole('button', { name: 'Remove', exact: true })
    .click()
  await admin.getByRole('heading', { name: '3 items', exact: true }).waitFor()
  assert.equal(
    ok(
      await memberApi.rpc('get_library_items', {
        p_collection_id: collection.id,
      }),
    ).length,
    4,
  )
  // Autosave must preserve local input and report a concurrent edit instead of overwriting it.
  await admin
    .getByRole('button', { name: 'Edit Timber care guide', exact: true })
    .click()
  const latest = ok(
    await authorApi.rpc('get_library_draft_items', {
      p_collection_id: collection.id,
    }),
  ).find((i) => i.title === 'Timber care guide')
  ok(
    await authorApi.rpc('save_library_item', {
      p_collection_id: collection.id,
      p_id: latest.id,
      p_expected_version: latest.edit_version,
      p_title: latest.title,
      p_description: 'Latest guidance saved by another editor.',
      p_url: latest.url,
      p_file_id: latest.file_id,
    }),
  )
  await dialog(admin)
    .getByLabel('Notes', { exact: true })
    .fill('My concurrent edit remains here.')
  await dialog(admin).getByRole('alert').waitFor()
  assert.equal(
    await dialog(admin).getByLabel('Notes', { exact: true }).inputValue(),
    'My concurrent edit remains here.',
  )
  assert.equal(
    ok(
      await authorApi.rpc('get_library_draft_items', {
        p_collection_id: collection.id,
      }),
    ).find((i) => i.id === latest.id).description,
    'Latest guidance saved by another editor.',
  )
  await dialog(admin)
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  await admin.getByRole('dialog', { name: 'Discard changes?', exact: true })
    .getByRole('button', { name: 'Discard changes', exact: true }).click()
  await admin.goto(`${url}&collection=${own}&mode=working`)
  await admin
    .getByRole('button', { name: 'Collection settings', exact: true })
    .click()
  await admin
    .getByRole('menuitem', { name: 'Delete draft', exact: true })
    .click()
  await dialog(admin)
    .getByRole('button', { name: 'Delete draft', exact: true })
    .click()
  await admin.getByRole('heading', { name: 'Library', exact: true }).waitFor()
  await member.setViewportSize({ width: 768, height: 1024 })
  await member.goto(url)
  await member
    .getByRole('button', { name: '+ New collection', exact: true })
    .click()
  await dialog(member)
    .getByLabel('Title', { exact: true })
    .fill('iPad collection ' + stamp)
  await dialog(member)
    .getByRole('radio', { name: /Inspiration/ })
    .check()
  assert(
    await member.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  )
  await member.screenshot({ path: 'ops/.tmp/library-new-ipad.png' })
  await dialog(member)
    .getByRole('button', { name: 'Create collection', exact: true })
    .click()
  await member
    .getByRole('button', { name: 'Write a note', exact: true })
    .click()
  await dialog(member).getByLabel('Title', { exact: true }).fill('iPad note')
  await dialog(member)
    .getByLabel('Notes', { exact: true })
    .fill('Added from the tablet flow.')
  await dialog(member)
    .getByRole('button', { name: 'Add note', exact: true })
    .click()
  await member
    .getByRole('button', { name: 'Edit iPad note', exact: true })
    .click()
  await dialog(member)
    .getByLabel('Notes', { exact: true })
    .fill('Updated from the tablet flow.')
  await dialog(member)
    .getByRole('status')
    .filter({ hasText: '✓ Saved' })
    .waitFor()
  const box = await dialog(member).boundingBox()
  assert(box.x >= 0 && box.x + box.width <= 768 + 1)
  await member.screenshot({ path: 'ops/.tmp/library-editor-ipad.png' })
  await dialog(member)
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  assert.deepEqual(errors, [])
  console.log(
    'PASS desktop/iPad library modal, personal drafts across pages, inline uploads, autosave, tags/search, submit/withdraw/changes/publish, immutable published revision and draft deletion',
  )
} catch (e) {
  for (const c of contexts)
    for (const p of c.pages()) {
      console.log(p.url(), (await p.locator('body').innerText()).slice(-5000))
      await p.screenshot({
        path: 'ops/.tmp/library-ui-failure-' + contexts.indexOf(c) + '.png',
      })
    }
  throw e
} finally {
  await browser.close()
}
