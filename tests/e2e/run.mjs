/**
 * Walks the real screens in a phone-sized browser against the Firebase emulators.
 * Checks the main journeys, persistence, offline sync, accessibility and page width.
 * Run with: npm run test:e2e   (set SHOTS=dir to keep screenshots)
 */
import { mkdirSync } from 'node:fs'
import { AxeBuilder } from '@axe-core/playwright'
import { chromium } from 'playwright'
import { preview } from 'vite'

const PORT = 4173, URL = `http://127.0.0.1:${PORT}`, SHOTS = process.env.SHOTS
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
await fetch('http://127.0.0.1:8080/emulator/v1/projects/demo-swovel/databases/(default)/documents', { method: 'DELETE' })
await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-swovel/accounts', { method: 'DELETE' })
const server = await preview({ mode: 'emulator', build: { outDir: 'dist-e2e' }, preview: { port: PORT, host: '127.0.0.1', strictPort: true } })
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
const problems = []
let passed = 0
const check = (ok, what) => { if (ok) passed++; else { problems.push(what); console.error('  FAIL', what) } }

async function person(email, viewport = { width: 375, height: 740 }, options = {}) {
  const context = await browser.newContext({ viewport, isMobile: viewport.width < 700, hasTouch: viewport.width < 700, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'], timezoneId: 'America/New_York', ...options })
  // The install offer has its own check below and would cover other screens.
  if (!options.userAgent && !options.offerInstall) await context.addInitScript(() => localStorage.setItem('swovel-install-later', String(Date.now() + 1e9)))
  const page = await context.newPage()
  page.setDefaultTimeout(12_000)
  page.on('pageerror', (e) => problems.push(`${email}: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|net::ERR|Could not reach Cloud Firestore|WebChannel/.test(m.text())) problems.push(`${email} console: ${m.text().slice(0, 300)}`) })
  await page.goto(URL)
  await page.getByLabel('Emulator account').fill(email)
  await page.getByRole('button', { name: 'Emulator sign-in' }).click()
  return page
}
async function look(page, name) {
  await page.waitForTimeout(250)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` })
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  check(wide <= 0, `${name}: page scrolls sideways by ${wide}px`)
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  check(!violations.length, `${name}: ${violations.map((v) => `${v.id} (${v.nodes[0].html.slice(0, 140)})`).join('; ')}`)
}
const go = (page, path) => page.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, path)
const button = (page, name, exact = false) => page.getByRole('button', { name, exact }).first()
const step = async (name, fn) => { const t = Date.now(); try { await fn(); console.log(`ok   ${name} (${Date.now() - t} ms)`) } catch (e) { problems.push(`${name}: ${e.message.split('\n').slice(0, 6).join(' ')}`); console.error(`FAIL ${name}: ${e.message.split('\n').slice(0, 8).join('\n')}`); if (SHOTS) await current?.screenshot({ path: `${SHOTS}/FAIL-${name.replace(/\W+/g, '-')}.png` }) } }
let current

const mgr = (current = await person('manager@example.test'))
await step('first manager is set up', async () => {
  await mgr.getByText('Finish setting up').waitFor()
  await look(mgr, '01-dashboard-first-run')
  await go(mgr, '/more/data'); await button(mgr, 'Load sample data').click(); await mgr.getByText('sample products are loaded').waitFor()
  await look(mgr, '02-data')
})
await step('owner approves the Claude connection', async () => {
  await go(mgr, '/connect-claude'); await mgr.getByText('Claude is not connected').waitFor()
  const callback = 'https://claude.ai/api/mcp/auth_callback'
  let sentTo
  await mgr.route(`${callback}**`, (r) => { sentTo = new globalThis.URL(r.request().url()); return r.fulfill({ body: 'Back at Claude', contentType: 'text/html' }) })
  await mgr.goto(`${URL}/connect-claude?${new URLSearchParams({ client_id: 'claude', redirect_uri: callback, response_type: 'code', state: 'abc', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256' })}`)
  await button(mgr, 'Allow').waitFor(); await look(mgr, '02b-connect-claude')
  await button(mgr, 'Allow').click(); await mgr.getByText('Back at Claude').waitFor()
  check(sentTo?.searchParams.get('state') === 'abc' && !!sentTo.searchParams.get('code'), 'approval returns a code to Claude')
  await mgr.goto(URL); await mgr.getByText('Finish setting up').waitFor()
})
await step('invite the team', async () => {
  await go(mgr, '/more/people')
  for (const [name, role] of [['Sam', 'supervisor'], ['Casey', 'closer'], ['Robin', 'closer']]) {
    await button(mgr, 'Invite').click()
    const d = mgr.getByRole('dialog')
    await d.getByLabel('Name').fill(name); await d.getByLabel('Email').fill(`${name.toLowerCase()}@example.test`); await d.getByLabel('Role').selectOption(role)
    await d.getByRole('button', { name: 'Send invitation' }).click(); await d.waitFor({ state: 'hidden' })
  }
  await mgr.getByText('Waiting to join').waitFor(); await look(mgr, '03-people')
})
await step('uninvited people see nothing', async () => {
  const p = (current = await person('stranger@example.test'))
  await p.getByText('You are not on the list yet').waitFor(); await look(p, '04-not-invited'); await p.context().close(); current = mgr
})
await step('an invitation email is all an iPhone employee needs', async () => {
  const email = 'pat@college.test'
  await go(mgr, '/more/people'); await button(mgr, 'Invite').click()
  const d = mgr.getByRole('dialog'); await d.getByLabel('Name').fill('Pat'); await d.getByLabel('Email').fill(email); await d.getByLabel('Role').selectOption('closer'); await look(mgr, '04a-invite'); await d.getByRole('button', { name: 'Send invitation' }).click(); await d.waitFor({ state: 'hidden' })
  await button(mgr, 'Resend').waitFor(); await mgr.getByText(`Invitation sent to ${email}`).waitFor(); await look(mgr, '04b-waiting-to-join')
  const mail = async () => (await (await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-swovel/oobCodes')).json()).oobCodes.filter((o) => o.email === email)
  // Separate browser contexts share nothing, like Safari and an installed app on an iPhone.
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
  const visitor = async (standalone) => { const context = await browser.newContext({ viewport: { width: 375, height: 740 }, isMobile: true, hasTouch: true, userAgent: IPHONE }); await context.addInitScript((home) => { localStorage.setItem('swovel-install-later', String(Date.now() + 1e9)); if (home) Object.defineProperty(navigator, 'standalone', { value: true }) }, standalone); const p = await context.newPage(); p.setDefaultTimeout(12_000); return p }
  const invitation = (await mail()).at(-1).oobLink
  await mgr.goto(invitation); await mgr.getByText('Someone else is signed in here').waitFor(); await look(mgr, '04c-other-account'); await button(mgr, 'Open Swovel HQ').click(); await button(mgr, 'Add a task').waitFor()
  const safari = (current = await visitor(false)); await safari.goto(invitation); await button(safari, "Start tonight's close").waitFor()
  check(!new globalThis.URL(safari.url()).search, 'the invitation should not stay in the address bar')
  // Add to Home Screen copies the cookies and nothing else.
  let cookies = []; for (let i = 0; i < 40 && !cookies.length; i++) { await safari.waitForTimeout(100); cookies = (await safari.context().cookies()).filter((c) => c.name === 'swovel_pass') }
  check(cookies.length === 1, 'Safari should hold a pass for the installed app')
  const app = (current = await visitor(true)); await app.context().addCookies(cookies); await app.goto(URL); await button(app, "Start tonight's close").waitFor()
  check(!(await app.context().cookies()).some((c) => c.name === 'swovel_pass'), 'the pass should be used up')
  await app.reload(); await button(app, "Start tonight's close").waitFor()
  // Signed out of the app, they ask for a link. It opens in Safari, and the app lets them in by itself.
  await go(app, '/account'); await button(app, 'Sign out').click(); await app.getByLabel('Email', { exact: true }).waitFor(); await look(app, '04d-sign-in')
  await go(safari, '/account'); await button(safari, 'Sign out').click(); await safari.getByLabel('Email', { exact: true }).waitFor(); check(!(await safari.context().cookies()).some((c) => c.name === 'swovel_pass'), 'signing out should drop the pass')
  await app.getByLabel('Email', { exact: true }).fill(email); await button(app, 'Email me a sign-in link').click(); await app.getByText('Check your email').waitFor(); await look(app, '04e-check-email'); await app.reload(); await app.getByText('Check your email').waitFor()
  const asked = (await mail()).at(-1).oobLink; await safari.goto(asked); await button(safari, 'Yes, sign me in').waitFor(); await look(safari, '04f-confirm'); await button(safari, 'Yes, sign me in').click(); await safari.getByText('Go back to the Swovel HQ app').waitFor()
  await button(app, "Start tonight's close").waitFor()
  await safari.goto('about:blank'); await safari.goto(asked); await safari.getByText('already used or has expired').waitFor(); await look(safari, '04g-used-link'); await safari.context().close()
  // Where the same browser asked, the link alone finishes it.
  await go(app, '/account'); await button(app, 'Sign out').click(); await app.getByLabel('Email', { exact: true }).fill(email); await button(app, 'Email me a sign-in link').click(); await app.getByText('Check your email').waitFor()
  await app.goto((await mail()).at(-1).oobLink); await button(app, "Start tonight's close").waitFor(); await app.context().close(); current = mgr
})
await step('capture and finish a task from anywhere', async () => {
  await go(mgr, '/inventory'); await button(mgr, 'Add a task').click()
  await mgr.getByLabel('What needs doing?').fill('Descale the grinder'); await mgr.getByRole('radio', { name: 'Today' }).click(); await look(mgr, '05-quick-task')
  await button(mgr, 'Save task').click(); check(mgr.url().endsWith('/inventory'), 'quick add should not leave the page'); await mgr.waitForTimeout(500)
  await go(mgr, '/'); await mgr.getByText('Descale the grinder').waitFor(); await mgr.waitForTimeout(500); await mgr.reload()
  await button(mgr, 'Complete Descale the grinder').click(); await mgr.getByText('Descale the grinder').waitFor({ state: 'hidden' })
  await button(mgr, 'Undo').click(); await mgr.getByText('Descale the grinder').waitFor()
})
await step('count inventory, pause and resume', async () => {
  await go(mgr, '/inventory/count'); await button(mgr, 'Count everything').click()
  await mgr.getByRole('heading', { level: 2 }).waitFor(); await mgr.getByRole('textbox').pressSequentially('3.5', { delay: 120 }); check((await mgr.getByRole('textbox').inputValue()) === '3.5', 'typing must stay on the same product'); await look(mgr, '06-count')
  await button(mgr, 'Next').click(); await button(mgr, 'None left').click(); await button(mgr, 'Skip').click(); await mgr.waitForTimeout(400)
  await button(mgr, 'Pause').click(); await go(mgr, '/inventory/count'); await mgr.getByRole('link', { name: 'Continue' }).click()
  await mgr.getByText('3 of 9').waitFor()
  for (let i = 0; i < 6; i++) { await mgr.getByRole('textbox').fill(String(i + 1)); await button(mgr, /^(Next|Review)$/).click() }
  await mgr.getByText('Review count').waitFor(); await look(mgr, '07-count-review')
  await button(mgr, 'Submit count').click(); await mgr.getByText('First count').first().waitFor()
  await go(mgr, '/inventory/supplier/half-mile'); await mgr.getByText('3.5 bags').waitFor(); await mgr.getByText('Never counted').waitFor(); await look(mgr, '08-supplier')
  await go(mgr, '/inventory/product/demo-7'); await mgr.getByText('Last counted').waitFor(); await look(mgr, '09-product')
})
let week
await step('prepare the weekly worksheet', async () => {
  await go(mgr, '/orders'); await button(mgr, 'Create the worksheet').click(); await mgr.getByText('Weekly worksheet').click()
  week = mgr.url().split('/').pop()
  await mgr.getByText('$926.18').waitFor()
  await mgr.getByLabel('Order Sample Decaf').click(); await mgr.getByText('Not final').waitFor()
  await mgr.getByLabel('Order Sample Decaf').click(); await mgr.getByLabel('Increase Sample Whole Milk quantity').click(); await mgr.getByText('$942.06').waitFor(); await look(mgr, '10-worksheet')
  const [pdf] = await Promise.all([mgr.waitForEvent('download'), button(mgr, 'Download PDF').click()])
  if (SHOTS) await pdf.saveAs(`${SHOTS}/worksheet.pdf`)
  check(pdf.suggestedFilename().endsWith('-DRAFT.pdf'), 'draft PDF should be labeled')
  await button(mgr, 'Share with Bookstore Manager').click(); await button(mgr, 'Mark as submitted to accounting').click(); await look(mgr, '11-submit'); await button(mgr, 'Yes, continue').click()
  await mgr.getByText('This worksheet is locked').waitFor(); await look(mgr, '12-worksheet-locked')
})
const sup = (current = await person('sam@example.test'))
await step('supervisor sees totals and enters PO numbers', async () => {
  await sup.getByText('$942.06').waitFor(); await look(sup, '20-supervisor')
  check(!(await sup.getByRole('button', { name: 'Add a task' }).count()), 'supervisor should not see manager tasks')
  await sup.getByRole('link', { name: /Enter PO numbers/ }).click()
  await sup.getByLabel('PO number for Half Mile').fill('00417'); await sup.getByLabel('PO number for Insight').fill('A-18/2'); await sup.getByLabel('PO number for URM').fill('00419'); await look(sup, '21-po')
  await button(sup, 'Save PO numbers').click(); await sup.getByText('PO numbers saved').waitFor()
  await go(sup, '/more/people'); await sup.waitForTimeout(300); check(new globalThis.URL(sup.url()).pathname === '/', 'supervisor must not open employee admin')
})
current = mgr
await step('manager places and receives an order', async () => {
  await go(mgr, `/orders/order/${week}_urm`); await mgr.getByText('00419').first().waitFor()
  check((await mgr.locator('pre').textContent()).includes('- 6 cases Sample Whole Milk'), 'message should list quantities')
  await mgr.getByLabel('Decrease Sample Black Tea order quantity').click(); await mgr.getByText('Different from what accounting received').waitFor(); await look(mgr, '13-order')
  await button(mgr, 'Copy order').click(); check((await mgr.evaluate(() => navigator.clipboard.readText())).includes('PO number: 00419'), 'copied order should include the PO')
  await button(mgr, 'I placed this order').click(); await button(mgr, 'Yes, it is placed').click()
  await button(mgr, 'Confirm a delivery').click(); await look(mgr, '14-receive'); await button(mgr, 'Add to inventory').click()
  await mgr.getByText('Received', { exact: true }).waitFor()
  await go(mgr, '/inventory/product/demo-7'); await mgr.getByText('Includes a delivery').waitFor()
})
await step('manager leaves a note for closers', async () => {
  await go(mgr, '/operations/instructions'); await button(mgr, 'New note').click()
  await mgr.getByLabel('Message').fill('Please clean the knock box tonight. Thank you!'); await look(mgr, '15-note'); await button(mgr, 'Save note').click(); await mgr.getByText('Nobody has acknowledged').waitFor()
})
const clo = (current = await person('casey@example.test'))
await step('closer finishes the night, partly offline', async () => {
  await clo.getByText('clean the knock box').waitFor(); await button(clo, 'Got It').click(); await look(clo, '30-closer-start')
  await button(clo, "Start tonight's close").click(); await clo.getByText('0 of 7 done').waitFor(); await look(clo, '31-checklist')
  await clo.getByText('Sample: Empty the knock box').click(); await clo.getByText('1 of 7 done').waitFor()
  await clo.context().setOffline(true); await clo.getByText('Sample: Wipe tables').click(); await clo.getByText('2 of 7 done').waitFor(); await clo.getByText('Offline, will sync').waitFor(); await look(clo, '32-offline')
  await button(clo, 'Sign Off and Complete Close').click(); await clo.getByText('Not quite finished').waitFor(); await button(clo, 'Back to the checklist').click()
  await clo.context().setOffline(false); await clo.getByText('Offline').waitFor({ state: 'hidden' }); await clo.waitForTimeout(1500); await clo.reload(); await clo.getByText('2 of 7 done').waitFor()
  await clo.getByLabel('More options for Sample: Sweep the floor').click(); await clo.getByLabel(/reason it could not/).fill('Broom is missing'); await look(clo, '33-unable'); await button(clo, 'Unable to complete').click()
  for (const t of ['Clean the espresso machine', 'Wipe down the counters', 'Take out the trash', 'Lock the doors']) await clo.getByText(`Sample: ${t}`).click()
  await clo.getByLabel('Notes for tomorrow').fill('Oat milk is nearly gone')
  await button(clo, 'Notify Manager').click(); await button(clo, 'We are out of').click(); await clo.getByLabel('What should they know?').pressSequentially('whole milk'); await look(clo, '36-notify'); await button(clo, 'Send now').click(); await clo.getByText(/^Sent .*We are out of whole milk/).waitFor()
  await button(clo, 'Report low stock').click(); await clo.getByLabel('Search products').fill('oat'); await clo.getByRole('button', { name: 'Sample Oat Milk', exact: true }).click(); await clo.getByRole('radio', { name: 'Low stock' }).click(); await look(clo, '34-report'); await button(clo, 'Send report').click()
  await button(clo, 'Sign Off and Complete Close').click(); await clo.getByText('Ready to sign off?').waitFor(); await look(clo, '35-sign-off')
  await clo.getByRole('dialog').getByRole('button', { name: 'Sign Off and Complete Close' }).click(); await clo.getByText("Tonight's close is complete").waitFor()
  for (const path of ['/orders', '/inventory', '/more/people', '/operations/training']) { await go(clo, path); await clo.waitForTimeout(150); check(new globalThis.URL(clo.url()).pathname === '/', `closer must not open ${path}`) }
})
await step('a second closer cannot take the same night', async () => {
  const p = (current = await person('robin@example.test')); await p.getByText('Casey signed off').waitFor(); await p.context().close()
})
current = mgr
await step('manager sees the result', async () => {
  await go(mgr, '/'); await mgr.getByText('Oat milk is nearly gone').waitFor(); await mgr.getByText('Reported by', { exact: false }).or(mgr.getByText('Casey,')).first().waitFor(); await look(mgr, '16-dashboard')
  if (SHOTS) await mgr.screenshot({ path: `${SHOTS}/16-dashboard-full.png`, fullPage: true })
  await mgr.getByRole('link', { name: /^Notifications/ }).click(); await mgr.getByRole('main').getByText('Casey started closing').waitFor(); await mgr.getByRole('main').getByText('Casey could not finish an item').waitFor(); await mgr.getByRole('main').getByText('Casey finished closing').click(); await mgr.getByText('Broom is missing').waitFor(); await mgr.getByRole('main').getByText('We are out of whole milk').first().waitFor(); await look(mgr, '17-closing-record')
  await go(mgr, '/operations/history'); await mgr.getByRole('link', { name: /Completed with exceptions/ }).waitFor(); await look(mgr, '18-history')
})
await step('training and settings', async () => {
  await go(mgr, '/operations/training'); await button(mgr, 'New trainee').click(); await mgr.getByLabel('Employee name').fill('Jordan'); await button(mgr, 'Start training').click()
  await mgr.getByText('Sample: Steam milk').click(); await mgr.getByRole('radio', { name: 'Independently verified' }).click(); await look(mgr, '19-training-item'); await button(mgr, 'Done').click(); await mgr.getByText('25%', { exact: true }).waitFor(); await look(mgr, '40-training')
  for (const [path, text, shot] of [['/operations/template', 'Closing checklist', '41-template'], ['/more/business', 'Business hours', '42-business'], ['/more/purchasing', 'Accounting approvals', '43-purchasing'], ['/more/suppliers/urm', 'Ordering schedule', '44-supplier'], ['/account', 'Send a test', '45-account'], ['/tasks', 'My tasks', '46-tasks'], ['/orders', 'Order history', '47-orders'], ['/inventory/product/new', 'Add a product', '48-new-product'], ['/inventory/reports', 'Sample Oat Milk', '49-reports']]) { await go(mgr, path); await mgr.getByText(text).first().waitFor(); await look(mgr, shot) }
})
await step('a break is added and removed as one', async () => {
  await go(mgr, '/more/business'); await mgr.getByLabel('First day').fill('2027-12-20'); await mgr.getByLabel('Last day').fill('2027-12-18'); await mgr.getByText('The last day is before the first day.').waitFor(); check(await button(mgr, 'Add day').isDisabled(), 'a backwards range must not be accepted')
  await mgr.getByLabel('Last day').fill('2027-12-26'); await mgr.getByLabel('Note (optional)').fill('Christmas break'); await mgr.getByText('orders fall in this time').waitFor(); await look(mgr, '62-break-form'); await button(mgr, 'Add 7 days').click()
  await mgr.getByText('Mon, Dec 20 to Sun, Dec 26').first().waitFor(); await mgr.waitForTimeout(600); await mgr.reload(); await go(mgr, '/more/business'); await mgr.getByText('· 7 days').waitFor(); await look(mgr, '63-break')
  await button(mgr, 'Remove Mon, Dec 20 to Sun, Dec 26').click(); await mgr.getByText('· 7 days').waitFor({ state: 'detached' })
})
await step('files: write, share, search and keep private', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
  const write = async (title, section, who, body, photo) => { await go(mgr, '/files/new'); await mgr.getByLabel('Title').fill(title); await mgr.getByLabel('Section').fill(section); await mgr.getByLabel('Who can see it').selectOption(who); await mgr.getByLabel('Text', { exact: true }).fill(body); if (photo) { await mgr.locator('input[type=file]').setInputFiles({ name: 'page.png', mimeType: 'image/png', buffer: png }); await mgr.getByAltText('New photo 1').waitFor() } await look(mgr, `64-edit-${who}`); await button(mgr, 'Save', true).click(); await mgr.getByRole('heading', { name: title, level: 1 }).waitFor() }
  await write('Sample amounts', 'Drinks', 'everyone', '# Shots\nSize | Shots\n8oz | 2\n\n1. Pull the shot\n2. Add **milk**\n\n- Smile', true)
  await mgr.getByText('Original photo', { exact: true }).click(); await mgr.getByAltText('Original page, photo 1').waitFor(); await look(mgr, '65-file')
  await write('Sample cash sheet', 'Cash', 'closers', 'Count the till'); await write('Sample manual', 'Manager', 'manager', 'Private page')
  await go(mgr, '/files'); await mgr.getByText('Sample manual').waitFor(); await look(mgr, '66-files')
  await go(mgr, '/files/new'); await mgr.getByLabel('Title').fill('Half done'); await mgr.getByRole('link', { name: 'Back' }).click(); await mgr.getByText('Leave without saving?').waitFor(); await button(mgr, 'Leave', true).click(); await mgr.getByText('Sample manual').waitFor()
  await go(clo, '/'); await clo.getByRole('link', { name: 'Files' }).last().click(); await clo.getByText('Sample cash sheet').waitFor(); check(!(await clo.getByText('Sample manual').count()), 'closers must not see a private file'); await look(clo, '67-files-closer')
  await go(mgr, '/more/people'); await button(mgr, 'Invite').click(); await mgr.getByLabel('Name').fill('Taylor'); await mgr.getByLabel('Email').fill('taylor@example.test'); await mgr.getByLabel('Role').selectOption('employee'); await mgr.getByRole('dialog').getByRole('button', { name: 'Send invitation' }).click(); await mgr.getByText('taylor@example.test ·').waitFor()
  const emp = (current = await person('taylor@example.test')); await emp.getByText('Sample amounts').waitFor(); check(!(await emp.getByText(/Sample (cash sheet|manual)/).count()), 'employees see only files shared with everyone'); await look(emp, '68-employee')
  await emp.getByLabel('Search every file').fill('milk'); await emp.getByText('Add milk').waitFor(); await emp.getByText('Sample amounts').click(); await emp.getByRole('cell', { name: '8oz' }).waitFor(); await emp.getByText('Original photo', { exact: true }).click(); await emp.getByAltText('Original page, photo 1').waitFor()
  await go(emp, '/inventory'); await emp.getByLabel('Search every file').waitFor(); await go(emp, '/account'); await emp.getByText('Employee', { exact: true }).waitFor(); await look(emp, '69-employee-account'); await emp.context().close(); current = mgr
  await go(mgr, '/files'); await mgr.getByText('Sample amounts').click(); await mgr.getByRole('link', { name: 'Edit' }).click(); await button(mgr, 'Archive file').click(); await mgr.getByText('Only you can see it now').waitFor(); await button(mgr, 'Undo').click(); await mgr.waitForTimeout(500)
})
await step('notifications appear while open and can be deleted', async () => {
  await go(clo, '/account'); await clo.getByText('Show details on the lock screen').waitFor(); check(!(await clo.getByRole('button', { name: 'Send a test' }).count()), 'closers must not see Send a test')
  await go(mgr, '/account'); await button(mgr, 'Send a test').click(); await mgr.getByText('It only reached the bell. No device').waitFor(); const pop = mgr.getByRole('status').filter({ hasText: 'Test notification. If you can see this' }); await pop.waitFor(); await pop.getByRole('button', { name: 'Open' }).click(); await mgr.getByRole('heading', { name: 'Notifications', level: 1 }).waitFor();  const rows = mgr.getByRole('main').getByRole('listitem'), test = mgr.getByRole('button', { name: 'Delete Test notification' }); await test.waitFor(); await look(mgr, '57-notifications'); const n = await rows.count()
  await test.click(); await test.waitFor({ state: 'detached' }); await button(mgr, 'Undo').click(); await test.waitFor(); check((await rows.count()) === n, 'Undo should bring the notification back')
  await button(mgr, 'Delete all').click(); await mgr.getByText('You are all caught up').waitFor(); await mgr.waitForTimeout(800); await mgr.reload(); await mgr.getByText('You are all caught up').waitFor()
  await go(mgr, '/operations/history'); await mgr.getByRole('link', { name: /Completed with exceptions/ }).waitFor()
})
await step('manager highlights a task', async () => {
  await go(mgr, '/operations/template'); await mgr.getByText('Sample: Sweep the floor').click(); await mgr.getByRole('radio', { name: 'red' }).click(); await look(mgr, '51-highlight'); await button(mgr, 'Save task').click(); await mgr.getByText('(highlighted red)').waitFor({ state: 'attached' }); await look(mgr, '52-template-red')
})
await step('preview shows other roles and saves nothing', async () => {
  // Every document except the clock-driven ones, before and after.
  const dump = async () => { const out = {}; for (const c of ['closings', 'closingDays', 'notifications', 'lowStockReports', 'instructionAcks', 'orders', 'weeks', 'products', 'counts', 'userPrefs', 'users', 'files']) { const r = await fetch(`http://127.0.0.1:8080/v1/projects/demo-swovel/databases/(default)/documents/${c}?pageSize=300`, { headers: { Authorization: 'Bearer owner' } }); out[c] = (await r.json()).documents?.map((d) => d.name + d.updateTime).sort() } return JSON.stringify(out) }
  await mgr.waitForTimeout(800); const before = await dump(); check(before.includes('closings/'), 'the before and after check should see records')
  await go(mgr, '/more'); await mgr.getByRole('main').getByRole('link', { name: /Preview/ }).click(); await mgr.getByText('nobody is notified').waitFor(); await look(mgr, '53-preview')
  await mgr.getByText('Your real closing checklist').click(); await button(mgr, "Start tonight's close").click(); await mgr.getByText('0 of 7 done').waitFor(); await look(mgr, '54-preview-closer')
  check(!(await mgr.getByRole('button', { name: 'Add a task' }).count()), 'closer preview must not show manager tools')
  for (const t of ['Empty the knock box', 'Wipe tables', 'Sweep the floor', 'Clean the espresso machine', 'Wipe down the counters', 'Take out the trash', 'Lock the doors']) await mgr.getByText(`Sample: ${t}`).click()
  await button(mgr, 'Notify Manager').click(); await mgr.getByLabel('What should they know?').fill('Trying it out'); await button(mgr, 'Send now').click(); await mgr.getByText(/^Sent .*Trying it out/).waitFor()
  await button(mgr, 'Report low stock').click(); await mgr.getByRole('button', { name: 'Sample Oat Milk', exact: true }).click(); await mgr.getByRole('radio', { name: 'Low stock' }).click(); await button(mgr, 'Send report').click(); await mgr.getByText('nothing was saved or sent').waitFor()
  await button(mgr, 'Sign Off and Complete Close').click(); await mgr.getByRole('dialog').getByRole('button', { name: 'Sign Off and Complete Close' }).click(); await mgr.getByText("Tonight's close is complete").waitFor()
  await go(mgr, '/account'); await button(mgr, 'Sign out').click(); await mgr.waitForTimeout(400); await mgr.getByText('Sample Closer').waitFor()
  await button(mgr, 'Bookstore Manager').click(); await mgr.getByText('Combined estimated total').first().waitFor(); await look(mgr, '55-preview-bookstore')
  await go(mgr, '/orders/po'); await mgr.waitForTimeout(400); await look(mgr, '56-preview-po'); await go(mgr, '/more/people'); await mgr.waitForTimeout(300); check(new globalThis.URL(mgr.url()).pathname === '/', 'preview must keep manager pages closed')
  await button(mgr, 'Employee', true).click(); await mgr.getByText('Sample amounts').waitFor(); check(!(await mgr.getByText('Sample manual').count()), 'the employee preview must hide private files'); await look(mgr, '70-preview-employee')
  await mgr.waitForTimeout(800); check((await dump()) === before, 'a preview must not change any record')
  await button(mgr, 'Exit preview').click(); await mgr.getByText('nobody is notified').waitFor(); await go(mgr, '/'); await button(mgr, 'Add a task').waitFor()
})
await step('tablet and desktop layouts', async () => {
  for (const [w, h, name] of [[820, 1100, 'tablet'], [1360, 850, 'desktop']]) { await mgr.setViewportSize({ width: w, height: h }); for (const [path, text] of [['/', 'Good '], [`/orders/week/${week}`, 'Combined estimated total']]) { await go(mgr, path); await mgr.getByText(text).first().waitFor(); await look(mgr, `50-${name}-${path === '/' ? 'home' : 'worksheet'}`) } }
})
await step('offers to install, in the way each device allows', async () => {
  const announce = (p) => p.evaluate(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = async () => { window.asked = true }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); dispatchEvent(e); return e.defaultPrevented })
  const pc = (current = await person('casey@example.test', { width: 1360, height: 850 }, { offerInstall: true })); await pc.getByText('Casey').first().waitFor()
  check(await announce(pc), 'the app should show its own install offer'); const card = pc.getByRole('region', { name: 'Install Swovel HQ' }); await card.waitFor(); await look(pc, '60-install-computer')
  await card.getByRole('button', { name: 'Install' }).click(); check(await pc.evaluate(() => window.asked), 'Install should open the browser window'); await card.waitFor({ state: 'hidden' })
  await announce(pc); await button(pc, 'Not now').click(); await pc.reload(); await pc.getByText('Casey').first().waitFor(); await announce(pc); await pc.waitForTimeout(300); check(!(await card.count()), 'Not now should last')
  await go(pc, '/account'); await button(pc, 'Install Swovel HQ').waitFor(); await pc.context().close()
  const ios = (current = await person('casey@example.test', undefined, { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' }))
  await ios.getByText('Add to Home Screen').waitFor(); await look(ios, '61-install-iphone'); await ios.context().close()
})
await step('signing out clears the device', async () => {
  await go(clo, '/account'); await button(clo, 'Sign out').click(); await button(clo, 'Sign in with Google').waitFor()
  await clo.waitForTimeout(1500); await button(clo, 'Sign in with Google').waitFor()
  const left = await clo.evaluate(async () => {
    const out = []
    for (const { name } of (await indexedDB.databases()).filter((d) => d.name.startsWith('firestore'))) {
      const d = await new Promise((ok, no) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
      for (const store of ['remoteDocuments', 'remoteDocumentsV14', 'mutations', 'documentOverlays'].filter((x) => d.objectStoreNames.contains(x))) {
        const n = await new Promise((ok) => { const r = d.transaction(store).objectStore(store).count(); r.onsuccess = () => ok(r.result) })
        if (n) out.push(`${store}: ${n}`)
      }
      d.close()
    }
    return out
  })
  check(!left.length, `offline data left behind: ${left}`)
})
await browser.close(); await server.close()
console.log(problems.length ? `\n${problems.length} problem(s), ${passed} checks passed:\n- ${problems.join('\n- ')}` : `\nAll journeys passed, ${passed} checks.`)
process.exit(problems.length ? 1 : 0)
