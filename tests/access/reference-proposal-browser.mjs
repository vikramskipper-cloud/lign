// Local end-to-end: visual discovery -> brief -> proposal changes -> acceptance.
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const require = createRequire(
    new URL('../../app/package.json', import.meta.url),
  ),
  { createClient } = require('@supabase/supabase-js')
const config = JSON.parse(
    readFileSync(new URL('../../ops/.tmp/access-local.json', import.meta.url)),
  ),
  f = JSON.parse(
    readFileSync(
      new URL('../../ops/.tmp/planning-fixture.json', import.meta.url),
    ),
  )
const parsed = new URL(config.API_URL)
assert(
  ['localhost', '127.0.0.1'].includes(parsed.hostname) &&
    parsed.port === '58321',
)
const opts = { auth: { persistSession: false, autoRefreshToken: false } },
  api = createClient(config.API_URL, config.ANON_KEY, opts),
  service = createClient(config.API_URL, config.SERVICE_ROLE_KEY, opts)
const ok = (r) => {
  assert.equal(r.error, null, r.error?.message)
  return r.data
}
ok(
  await api.auth.signInWithPassword({
    email: f.people.owner.email,
    password: f.password,
  }),
)
const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH,
  }),
  contexts = [],
  errors = [],
  base = 'http://127.0.0.1:5179',
  png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
  )
async function login(email) {
  const c = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  contexts.push(c)
  const p = await c.newPage()
  p.setDefaultTimeout(25000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(base + '/sign-in')
  await p.getByLabel('Work email').fill(email)
  await p.getByLabel('Password', { exact: true }).fill(f.password)
  await p.getByRole('button', { name: 'Sign in', exact: true }).click()
  await p.waitForURL((u) => u.pathname !== '/sign-in')
  return p
}
async function rpcClick(page, rpc, button, container = page) {
  const response = page.waitForResponse((r) => r.url().endsWith('/rpc/' + rpc))
  await container.getByRole('button', { name: button, exact: true }).click()
  const r = await response
  assert(r.ok(), `${rpc}: ${await r.text()}`)
}
async function upload(page, input, file) {
  const response = page.waitForResponse((r) =>
    r.url().endsWith('/rpc/finalize_planning_upload'),
  )
  const chooser = page.waitForEvent('filechooser')
  await input.click()
  await (await chooser).setFiles(file)
  const r = await response
  assert(r.ok(), await r.text())
}
try {
  const reviewer = await login(f.people.manager.email),
    owner = await login(f.people.owner.email),
    stamp = Date.now()
  await owner.goto(`${base}/workspace/${f.wsA}/projects`)
  await owner
    .getByRole('button', { name: 'New project', exact: true })
    .first()
    .click()
  const dialog = owner.getByRole('dialog')
  await dialog
    .getByLabel('Project name', { exact: true })
    .fill('Visual proposal browser ' + stamp)
  await dialog.getByRole('button',{name:'Edit',exact:true}).click()
  await dialog
    .getByLabel('Project code', { exact: true })
    .fill('V' + String(stamp).slice(-10))
  await dialog.getByRole('button', { name: 'Project type', exact: true }).click()
  await dialog.getByRole('menuitemradio', { name: 'Interior design', exact: true }).click()
  await dialog
    .getByRole('button', { name: 'Create project', exact: true })
    .click()
  await owner.waitForURL((u) => u.pathname.endsWith('/brief'))
  const id = new URL(owner.url()).pathname.split('/project/')[1].split('/')[0],
    project = `${base}/workspace/${f.wsA}/project/${id}`
  ok(
    await api.rpc('add_project_participant', {
      p_project_id: id,
      p_workspace_member_id: null,
      p_stakeholder_id: f.people.client.stakeholderId,
      p_role: 'approver',
    }),
  )
  const area = ok(
    await api.rpc('save_project_area', {
      p_project_id: id,
      p_name: 'Reception',
    }),
  )
  await owner.goto(project + '/references')
  await owner.getByText('Create a reference board', { exact: true }).click()
  await owner
    .getByLabel('Board title', { exact: true })
    .fill('Reception direction')
  await owner.getByLabel('Board area', { exact: true }).selectOption(area)
  await rpcClick(owner, 'save_reference_board', 'Create board')
  await owner.getByText('Suggest or add a reference', { exact: true }).click()
  await owner
    .getByLabel('New reference title', { exact: true })
    .fill('Warm palette')
  await owner
    .getByLabel('Why this reference?', { exact: true })
    .fill('Use the colour and texture; retain our layout')
  await owner
    .getByLabel('Source URL (optional)', { exact: true })
    .fill('https://example.com/palette')
  await rpcClick(owner, 'save_reference_card', 'Add reference')
  const card = owner.getByRole('article', { name: 'Warm palette', exact: true })
  await card
    .getByText('Edit reference or attach a file', { exact: true })
    .click()
  await upload(
    owner,
    card.getByLabel('Attach reference file', { exact: true }),
    { name: 'Palette.png', mimeType: 'image/png', buffer: png },
  )
  await card.getByRole('img', { name: 'Palette.png', exact: true }).waitFor()
  await rpcClick(owner, 'share_reference_board', 'Share with client')
  const client = await login(f.people.client.email)
  await client.goto(project + '/references')
  const clientCard = client.getByRole('article', {
    name: 'Warm palette',
    exact: true,
  })
  await clientCard
    .getByLabel('Your preference note', { exact: true })
    .fill('I like the warm colour')
  await rpcClick(client, 'set_reference_preference', 'Shortlist', clientCard)
  assert.equal(
    await clientCard
      .getByRole('button', { name: 'Include in brief', exact: true })
      .count(),
    0,
  )
  await clientCard.getByRole('button', { name: /Comments/ }).click()
  await clientCard
    .getByLabel('Reference comment', { exact: true })
    .fill('Keep the existing reception layout')
  await rpcClick(client, 'add_reference_comment', 'Post comment', clientCard)
  await client.getByText('Suggest or add a reference', { exact: true }).click()
  await client
    .getByLabel('New reference title', { exact: true })
    .fill('Client fabric')
  await client
    .getByLabel('Why this reference?', { exact: true })
    .fill('This texture is my preference')
  await rpcClick(client, 'save_reference_card', 'Add reference')
  const own = client.getByRole('article', {
    name: 'Client fabric',
    exact: true,
  })
  await own
    .getByText('Edit reference or attach a file', { exact: true })
    .click()
  await upload(
    client,
    own.getByLabel('Attach reference file', { exact: true }),
    { name: 'Fabric.png', mimeType: 'image/png', buffer: png },
  )
  await own.getByRole('img', { name: 'Fabric.png', exact: true }).waitFor()
  await owner.reload()
  await rpcClick(
    owner,
    'set_reference_selection',
    'Include in brief',
    owner.getByRole('article', { name: 'Warm palette', exact: true }),
  )
  const receptionBoardId = new URL(owner.url()).searchParams.get('board')
  const templateId = ok(
    await api.rpc('save_reference_board', {
      p_project_id: id,
      p_title: 'Firm material template',
      p_kind: 'template',
    }),
  )
  ok(
    await api.rpc('save_reference_card', {
      p_board_id: templateId,
      p_title: 'Template material',
      p_url: 'https://example.com/template-material',
    }),
  )
  await owner.goto(project + '/references?board=' + templateId)
  const templateCard = owner.getByRole('article', {
    name: 'Template material',
    exact: true,
  })
  await templateCard
    .getByText('Edit reference or attach a file', { exact: true })
    .click()
  await upload(
    owner,
    templateCard.getByLabel('Attach reference file', { exact: true }),
    { name: 'Template material.png', mimeType: 'image/png', buffer: png },
  )
  await templateCard
    .getByRole('img', { name: 'Template material.png', exact: true })
    .waitFor()
  const sourceFile = ok(
    await api.rpc('get_reference_board', { p_board_id: templateId }),
  ).cards[0].file
  await owner.getByText('Use this template', { exact: true }).click()
  await owner
    .getByLabel('New mood board title', { exact: true })
    .fill('Reception template copy')
  await owner.getByLabel('Use template for', { exact: true }).selectOption(area)
  await rpcClick(
    owner,
    'duplicate_reference_template',
    'Create mood board from template',
  )
  await owner
    .getByRole('heading', { name: 'Reception template copy', exact: true })
    .waitFor()
  const copiedCard = owner.getByRole('article', {
    name: 'Template material',
    exact: true,
  })
  await copiedCard
    .getByText('Edit reference or attach a file', { exact: true })
    .click()
  await rpcClick(
    owner,
    'remove_reference_attachment',
    'Remove current attachment',
    copiedCard,
  )
  assert.equal(
    ok(await api.rpc('get_reference_board', { p_board_id: templateId }))
      .cards[0].file.id,
    sourceFile.id,
  )
  await owner.goto(project + '/references?board=' + receptionBoardId)
  console.log(
    'PASS visual template copy and card-scoped attachment removal preserve the source template',
  )
  console.log(
    'PASS before agreement: area mood boards, actual image uploads, client shortlists/comments and client-suggested references; only the team selects brief direction',
  )
  await owner.goto(project + '/brief')
  await owner
    .getByLabel('What should this project achieve?', { exact: true })
    .fill('A warm and welcoming reception')
  await owner
    .getByLabel('What should we deliver?', { exact: true })
    .fill('Concepts, drawings and a finish sample')
  await owner
    .getByRole('tab', { name: '2. Clarify requirements', exact: true })
    .click()
  await owner.getByRole('button', { name: 'Add an item', exact: true }).click()
  const item = owner.getByRole('region', { name: 'Brief item 1', exact: true })
  await item.getByLabel('Item title', { exact: true }).fill('Seats six')
  await item
    .getByLabel('How will we check this?', { exact: true })
    .fill('Count six seats in the approved layout')
  await item.getByRole('checkbox', { name: /Reception/ }).check()
  await owner
    .getByRole('tab', { name: '4. Review and agree', exact: true })
    .click()
  await owner
    .getByLabel('Client / brief approver', { exact: true })
    .selectOption({ label: 'Planning client' })
  await rpcClick(owner, 'save_project_brief', 'Save draft')
  await owner
    .getByText('Unsaved changes', { exact: true })
    .waitFor({ state: 'hidden' })
  await rpcClick(
    owner,
    'transition_project_brief',
    'Review and request agreement',
  )
  await client.goto(project + '/brief?step=references')
  await client
    .getByRole('heading', {
      name: 'References for the brief',
      exact: true,
    })
    .waitFor()
  await client
    .getByRole('heading', { name: 'Warm palette', exact: true })
    .waitFor()
  await client
    .getByRole('tab', { name: '4. Review and agree', exact: true })
    .click()
  await client
    .getByLabel(
      'I agree to this brief revision, including its requirements, preferences, assumptions and references.',
      { exact: true },
    )
    .check()
  await rpcClick(client, 'respond_project_brief', 'Agree this revision')
  await owner.goto(project + '/brief?step=agreement')
  await rpcClick(
    owner,
    'generate_brief_requirements',
    'Create draft requirements',
  )
  await owner.goto(project + '/designs')
  await owner
    .getByRole('heading', {
      name: 'Accept the proposal before detailed design',
      exact: true,
    })
    .waitFor()
  await owner
    .getByRole('link', { name: 'Open design proposal', exact: true })
    .click()
  await client.goto(project + '/proposal')
  await client
    .getByText('The team is preparing your design proposal.', { exact: false })
    .waitFor()
  assert.equal(
    await client.getByLabel('Proposal title', { exact: true }).count(),
    0,
  )
  console.log(
    'PASS selected direction is preserved in brief agreement; an agreed brief unlocks proposal preparation while detailed design remains gated',
  )
  await owner
    .getByLabel('Proposal title', { exact: true })
    .fill('Reception design proposal')
  await owner
    .getByLabel('Proposal summary', { exact: true })
    .fill('Warm oak reception with six seats')
  await owner
    .getByLabel('Included scope', { exact: true })
    .fill('Reception seating and finishes')
  await owner
    .getByLabel('Indicative budget and currency', { exact: true })
    .fill('INR 500000, indicative')
  await owner.getByLabel('Indicative timing', { exact: true }).fill('Six weeks')
  await owner
    .getByLabel('Assumptions and exclusions', { exact: true })
    .fill('Existing shell retained')
  await owner
    .getByLabel('Proposal approver', { exact: true })
    .selectOption({ label: 'Planning client' })
  await owner
    .getByRole('button', { name: 'Add concept section', exact: true })
    .click()
  await owner.getByLabel('Concept area', { exact: true }).selectOption(area)
  await owner
    .getByLabel('Proposed concept', { exact: true })
    .fill('Retain the layout and introduce warm oak seating')
  await owner
    .getByLabel('Proposed materials and finishes', { exact: true })
    .fill('Oak and linen')
  await owner.getByRole('checkbox', { name: /^Warm palette/ }).check()
  await owner.getByRole('checkbox', { name: /^Seats six/ }).check()
  await rpcClick(owner, 'save_project_proposal', 'Save and start proposal')
  await owner
    .getByText('Unsaved changes', { exact: true })
    .waitFor({ state: 'hidden' })
  await upload(
    owner,
    owner.getByLabel('Upload proposal file', { exact: true }),
    {
      name: 'Concept package.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Original proposal package: six seats and warm oak.'),
    },
  )
  await owner.getByRole('button', { name: /^Concept package.txt/ }).waitFor()
  await client.reload()
  assert.equal(
    await client.getByRole('button', { name: /^Concept package.txt/ }).count(),
    0,
  )
  await rpcClick(
    owner,
    'transition_project_proposal',
    'Submit proposal for internal review',
  )
  await reviewer.goto(project + '/proposal')
  await reviewer
    .getByLabel('Internal review note', { exact: true })
    .fill('The concept and package match the brief')
  await rpcClick(
    reviewer,
    'transition_project_proposal',
    'Review and request client acceptance',
  )
  await client.reload()
  await client.getByRole('button', { name: /^Concept package.txt/ }).waitFor()
  await client
    .getByLabel('Acceptance note or changes requested', { exact: true })
    .fill('Please increase seating to eight')
  await rpcClick(client, 'respond_project_proposal', 'Request proposal changes')
  await owner.reload()
  await owner
    .getByLabel('Proposal summary', { exact: true })
    .fill('Warm oak reception with eight seats')
  await rpcClick(owner, 'save_project_proposal', 'Save proposal draft')
  await owner
    .getByText('Unsaved changes', { exact: true })
    .waitFor({ state: 'hidden' })
  await rpcClick(owner, 'remove_planning_file', 'Remove Concept package.txt')
  await upload(
    owner,
    owner.getByLabel('Upload proposal file', { exact: true }),
    {
      name: 'Revised package.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(
        'Revised proposal package: eight seats and warm oak.',
      ),
    },
  )
  await rpcClick(
    owner,
    'transition_project_proposal',
    'Submit proposal for internal review',
  )
  await reviewer.goto(project + '/proposal')
  await rpcClick(
    reviewer,
    'transition_project_proposal',
    'Review and request client acceptance',
  )
  await client.reload()
  await client
    .getByLabel('Proposal view', { exact: true })
    .selectOption({ label: 'Revision 1 · Changes requested' })
  await client.getByRole('button', { name: /^Concept package.txt/ }).waitFor()
  assert.equal(
    await client
      .getByRole('button', { name: 'Accept proposal revision', exact: true })
      .count(),
    0,
  )
  await client.getByLabel('Proposal view', { exact: true }).selectOption('')
  await client.getByRole('button', { name: /^Revised package.txt/ }).waitFor()
  assert(
    await client
      .getByRole('button', { name: 'Accept proposal revision', exact: true })
      .isDisabled(),
  )
  await client
    .getByLabel(
      'I have reviewed this exact proposal revision, its scope, files, references and agreed brief, and accept it as the basis for detailed design.',
      { exact: true },
    )
    .check()
  await rpcClick(client, 'respond_project_proposal', 'Accept proposal revision')
  await owner.getByRole('link', { name: 'Design assets', exact: true }).click()
  await owner
    .getByRole('button', { name: 'New asset', exact: true })
    .first()
    .waitFor()
  console.log(
    'PASS working proposal/file privacy, internal review, client changes, retained revision-one files, independent acceptance of revision two and SPA design unlock',
  )
  await client.setViewportSize({ width: 390, height: 844 })
  await client
    .getByRole('heading', { name: 'Design proposal', exact: true })
    .waitFor()
  assert(
    await client.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  )
  mkdirSync('ops/.tmp', { recursive: true })
  await client.screenshot({
    path: 'ops/.tmp/proposal-mobile.png',
    fullPage: true,
  })
  await owner.goto(project + '/references')
  await owner.setViewportSize({ width: 390, height: 844 })
  await owner
    .getByRole('article', { name: 'Warm palette', exact: true })
    .waitFor()
  await owner
    .getByRole('img', { name: 'Palette.png', exact: true })
    .scrollIntoViewIfNeeded()
  await owner.waitForFunction(() =>
    Array.from(document.images).every((i) => i.complete && i.naturalWidth > 0),
  )
  assert(
    await owner.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  )
  await owner.screenshot({
    path: 'ops/.tmp/reference-boards-mobile.png',
    fullPage: true,
  })
  assert.deepEqual(errors, [])
  console.log(
    'PASS mobile reference boards and reviewed proposal fit; no browser page errors',
  )
} catch (e) {
  mkdirSync('ops/.tmp', { recursive: true })
  for (let i = 0; i < contexts.length; i++) {
    const p = contexts[i].pages()[0]
    if (p) {
      console.log('Failure page', new URL(p.url()).pathname)
      console.log((await p.locator('body').innerText()).slice(-3000))
      await p.screenshot({
        path: `ops/.tmp/reference-proposal-error-${i}.png`,
        fullPage: true,
      })
    }
  }
  throw e
} finally {
  await browser.close()
}
