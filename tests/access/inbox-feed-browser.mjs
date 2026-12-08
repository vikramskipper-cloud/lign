// Local-only drawer regression with scoped notifications and a real recipient-filtered realtime feed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { signInLocal } from './helpers/local-browser-auth.mjs'

const require = createRequire(new URL('../../app/package.json', import.meta.url))
const { createClient } = require('@supabase/supabase-js')
const config = JSON.parse(readFileSync(new URL('../../ops/.tmp/access-local.json', import.meta.url)))
const fixture = JSON.parse(readFileSync(new URL('../../ops/.tmp/planning-fixture.json', import.meta.url)))
assert.equal(new URL(config.API_URL).host, '127.0.0.1:58321')
const options = { auth: { persistSession: false, autoRefreshToken: false } }
const service = createClient(config.API_URL, config.SERVICE_ROLE_KEY, options)
const api = createClient(config.API_URL, config.ANON_KEY, options)
const ok = (result) => { assert.equal(result.error, null, result.error?.message); return result.data }
const owner = fixture.people.owner
ok(await api.auth.signInWithPassword({ email: owner.email, password: fixture.password }))

const stamp = Date.now()
const org = ok(await service.from('organizations')
  .insert({ name: 'Notification test studio', slug: 'notification-test-' + stamp }).select('id').single()).id
ok(await service.from('organization_members').insert({
  organization_id: org, user_id: owner.userId, role: 'owner', status: 'active', activated_at: new Date().toISOString(),
}))
const workspace = ok(await api.rpc('create_workspace_team', {
  p_organization_id: org, p_name: 'Design team', p_lead_user_id: null, p_member_user_ids: [],
}))
const project = ok(await api.rpc('create_project_with_client', { p_workspace_id: workspace, p_name: 'North Gate' }))[0].out_project_id
const actor = fixture.people.senior.userId
const source = async () => ok(await service.from('activity_events').insert({
  workspace_id: workspace, project_id: project, event_type: 'project.updated', actor_kind: 'user',
  actor_profile_id: actor, subject_kind: 'project', subject_id: project,
}).select('id').single()).id

async function seed(eventType, label, options = {}) {
  const row = ok(await service.from('notifications').insert({
    workspace_id: workspace, project_id: project, recipient_profile_id: options.recipient ?? owner.userId,
    source_event_id: await source(), event_type: eventType, notification_type: eventType,
    category: options.category ?? 'project_activity', subject_kind: 'project',
    subject_id: options.subject ?? randomUUID(), subject_label: label,
    actor_profile_id: options.system ? null : actor,
    payload: {
      actor_display_name: options.system ? 'System' : 'North Gate Demo Designer',
      deep_link: { kind: 'project', id: project },
      excerpt: options.excerpt,
    },
    created_at: options.date ?? new Date().toISOString(),
  }).select('id').single())
  return row.id
}

const sharedId = randomUUID()
const first = await seed('comment.mentioned', 'Reception plan', { category: 'mentions', subject: sharedId, excerpt: '@Studio owner check the reception plan.' })
const second = await seed('comment.mentioned', 'Reception plan', { category: 'mentions', subject: sharedId, excerpt: '@Studio owner the new reception notes are ready.' })
await seed('approval.approved', 'Final Entrance', { system: true })
await seed('release.finalized', 'General release activity')
await seed('chat.reply', 'A regular chat reply')
await seed('comment.mentioned', 'Someone else’s mention', { category: 'mentions', recipient: actor })
for (let i = 0; i < 21; i++) {
  await seed('comment.on_your_work', 'Earlier design ' + i, { date: new Date(stamp - (8 + i) * 86_400_000).toISOString() })
}
const initial = ok(await api.rpc('list_notification_drawer', { p_org: org, p_unread: true, p_limit: 2 }))
assert.equal(initial.unread_count, 24)
assert(initial.next_cursor)
assert.deepEqual(initial.rows.find((row) => row.object_name === 'Reception plan').ids.sort(), [first, second].sort())
assert((await createClient(config.API_URL, config.ANON_KEY, options).rpc('list_notification_drawer', { p_org: org })).error)
const other = createClient(config.API_URL, config.ANON_KEY, options)
ok(await other.auth.signInWithPassword({ email: fixture.people.senior.email, password: fixture.password }))
assert.equal(ok(await other.rpc('list_notification_drawer', { p_org: org })).rows.length, 0)
ok(await other.rpc('update_notification_drawer', { p_org: org, p_action: 'read', p_ids: [first, second] }))
assert(ok(await service.from('notifications').select('read_at').in('id', [first, second])).every((row) => !row.read_at))

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH })
const base = 'http://127.0.0.1:5179'
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
await context.route('**/*', (route) => new URL(route.request().url()).hostname.endsWith('supabase.co') ? route.abort() : route.continue())
const page = await context.newPage()
const errors = []
const realtimeEvents = []
page.on('websocket', (socket) => {
  if (!socket.url().includes('/realtime/')) return
  socket.on('framereceived', ({ payload }) => {
    const frame = JSON.parse(payload)
    const { topic, event, payload: body } = Array.isArray(frame)
      ? { topic: frame[2], event: frame[3], payload: frame[4] }
      : frame
    if (topic?.startsWith('realtime:notifications:profile:')) realtimeEvents.push([event, body?.status, body?.extension])
  })
  socket.on('socketerror', (error) => realtimeEvents.push(error))
})
page.on('pageerror', (error) => errors.push(error.message))
page.setDefaultTimeout(30000)

try {
  await signInLocal(page, base, owner.email, fixture.password)
  await page.goto(`${base}/projects?org=${org}`)
  const bell = page.getByRole('button', { name: 'Notifications, 24 unread', exact: true })
  await bell.waitFor()
  assert.equal(Math.round((await bell.locator('.notification-badge').boundingBox()).width), 7)
  await bell.click()
  const drawer = page.getByRole('dialog', { name: 'Notifications', exact: true })
  const close = drawer.getByRole('button', { name: 'Close notifications', exact: true })
  await close.and(page.locator(':focus')).waitFor()
  assert.equal(new URL(page.url()).pathname, '/projects')
  assert.equal(new URL(page.url()).searchParams.get('notifications'), 'open')
  assert.equal(await page.locator('.app-global-sidebar a[aria-current=page]').textContent(), 'Projects')
  await drawer.locator('.notification-row').first().waitFor()
  assert.equal(await drawer.getByRole('tab', { name: 'Unread 24' }).getAttribute('aria-selected'), 'true')
  assert.equal(Math.round((await drawer.boundingBox()).y), 48)
  const grouped = drawer.locator('.notification-row').filter({ hasText: 'Reception plan' })
  assert.equal(await grouped.count(), 1)
  await grouped.getByText('Demo Designer', { exact: true }).waitFor()
  await grouped.getByText('· 2 updates', { exact: true }).waitFor()
  await grouped.getByText(/reception notes are ready/).waitFor()
  assert.equal(await drawer.getByText(/General release activity|Someone else’s mention|A regular chat reply|High priority/).count(), 0)
  await drawer.getByText('Design Final Entrance was approved', { exact: true }).waitFor()
  await grouped.hover()
  const markRead = page.waitForResponse((response) => response.url().endsWith('/rpc/update_notification_drawer'))
  await grouped.getByRole('button', { name: 'Mark as read', exact: true }).click()
  assert.equal((await markRead).ok(), true)
  await grouped.waitFor({ state: 'hidden' })
  assert(ok(await service.from('notifications').select('read_at').in('id', [first, second])).every((row) => row.read_at))

  await drawer.getByRole('tab', { name: 'All', exact: true }).click()
  await grouped.waitFor()
  await grouped.hover()
  await grouped.getByRole('button', { name: 'Archive', exact: true }).click()
  await grouped.waitFor({ state: 'hidden' })
  await drawer.getByRole('button', { name: 'Filter', exact: true }).click()
  await drawer.getByLabel('Show archived').check()
  await grouped.waitFor()
  await drawer.getByLabel('Type', { exact: true }).selectOption('approvals')
  await drawer.getByText('Nothing matches these filters', { exact: true }).waitFor()
  await drawer.locator('.notification-empty').getByRole('button', { name: 'Clear filters' }).click()
  await drawer.getByText('Earlier design 0', { exact: true }).waitFor()
  await drawer.getByRole('button', { name: 'Load more notifications' }).scrollIntoViewIfNeeded()
  await drawer.getByText('Earlier design 20', { exact: true }).waitFor()
  await drawer.getByRole('button', { name: 'Mark all read', exact: true }).click()
  await drawer.getByRole('tab', { name: 'Unread 0' }).click()
  await drawer.getByText("You're all caught up", { exact: true }).waitFor()
  await page.screenshot({ path: 'ops/.tmp/notifications-drawer.png' })
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Notifications, 0 unread', exact: true }).and(page.locator(':focus')).waitFor()

  await page.goto(`${base}/notifications?org=${org}`)
  await page.waitForURL((url) => url.pathname === '/projects' && url.searchParams.get('notifications') === 'open')
  await drawer.waitFor()
  await page.locator('.notification-bell').click()
  await drawer.waitFor({ state: 'hidden' })
  await page.locator('.notification-bell').click()
  await drawer.waitFor()
  await page.mouse.click(340, 155)
  await drawer.waitFor({ state: 'hidden' })

  await page.waitForFunction(() => document.querySelector('.notification-bell')?.getAttribute('aria-expanded') === 'false')
  const liveId = await seed('review.opened', 'Arrival drawing', { category: 'assigned_to_me' })
  assert.equal(ok(await api.rpc('list_notification_drawer', { p_org: org, p_notification_id: liveId })).rows[0]?.action_required, true)
  const live = page.locator('.notification-toast')
  await live.getByText(/submitted design Arrival drawing for your review/).waitFor()
  await seed('approval.sent', 'Counter drawing', { category: 'assigned_to_me' })
  assert.equal(await live.count(), 1)
  await live.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await live.getByText(/asked you to approve design Counter drawing/).waitFor()
  await live.getByRole('link', { name: 'Open approval', exact: true }).click()
  await page.waitForURL((url) => url.pathname.endsWith(`/project/${project}/overview`))
  assert.deepEqual(errors, [])
  console.log('PASS scoped notification drawer, grouping and batch actions, filters, pagination, legacy redirect, focus, realtime and toast queue')
} catch (error) {
  await page.screenshot({ path: 'ops/.tmp/notification-drawer-failure.png' })
  console.log((await page.locator('body').innerText()).slice(-5000))
  console.log('Realtime events', realtimeEvents)
  throw error
} finally {
  await browser.close()
}
