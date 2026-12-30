/**
 * Checks that the Update button moves every open window to a new version.
 * Serves one build, then the same build with a changed page and service worker, as after a deploy.
 * Run by npm run test:e2e, after run.mjs. Needs the emulators and dist-e2e.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { preview } from 'vite'

const PORT = 4174, URL = `http://127.0.0.1:${PORT}`, OLD = process.env.DIST ?? 'dist-e2e'
const site = mkdtempSync(join(tmpdir(), 'swovel-update-'))
const serve = (dir) => { rmSync(site, { recursive: true, force: true }); cpSync(dir, site, { recursive: true }) }
/** Marks the page as new and changes its entry in the service worker, which is how a browser notices a deploy. */
function deploy() {
  const edit = (file, from, to) => { const p = join(site, file), text = readFileSync(p, 'utf8'), next = text.replace(from, to); if (next === text) throw new Error(`could not mark ${file} as new`); writeFileSync(p, next) }
  edit('index.html', '<head>', '<head><meta name="build" content="next">')
  edit('sw.js', /"revision":"\w+","url":"index.html"/, '"revision":"next","url":"index.html"')
}
serve(OLD)
const server = await preview({ mode: 'emulator', build: { outDir: site }, preview: { port: PORT, host: '127.0.0.1', strictPort: true } })
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
const offer = (p) => p.getByRole('button', { name: 'Update', exact: true })
const isNew = (p) => p.evaluate(() => !!document.querySelector('meta[name=build]'))
const home = (p) => p.getByRole('navigation', { name: 'Main' }).last().waitFor()
const updated = (p) => p.waitForFunction(() => document.querySelector('meta[name=build]') && document.querySelector('nav'))
async function open() {
  serve(OLD)
  const context = await browser.newContext({ viewport: { width: 375, height: 740 }, isMobile: true, hasTouch: true })
  await context.addInitScript(() => localStorage.setItem('swovel-install-later', String(Date.now() + 1e9)))
  const page = await context.newPage(); page.setDefaultTimeout(10_000)
  await page.goto(URL); await page.getByLabel('Emulator account').fill('manager@example.test'); await page.getByRole('button', { name: 'Emulator sign-in' }).click(); await home(page)
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  if (await offer(page).count()) throw new Error('a first install must not offer an update')
  return { context, page }
}
const look = (p) => p.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update() })
let failed = 0
const step = async (name, fn) => { try { const { context, page } = await open(); await fn(page, context); await context.close(); console.log(`ok   ${name}`) } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message.split('\n').slice(0, 4).join(' ')}`) } }

await step('updates while open', async (p) => { deploy(); await look(p); await offer(p).tap(); await updated(p); if (await offer(p).count()) throw new Error('still offering after the update') })
await step('offers on the first open after a deploy', async (p) => { deploy(); await p.reload(); await home(p); await offer(p).tap(); await updated(p) })
await step('updates a second window after the first one updated', async (p, context) => {
  const q = await context.newPage(); q.setDefaultTimeout(10_000); await q.goto(URL); await home(q)
  deploy(); await look(p); await offer(q).waitFor(); await offer(p).tap(); await updated(p)
  if (await isNew(q)) throw new Error('the second window must not reload by itself')
  await offer(q).tap(); await updated(q)
})
await step('updates when the new version never takes over by message', async (p) => {
  await p.evaluate(() => { ServiceWorker.prototype.postMessage = () => {} })
  deploy(); await look(p); const loaded = p.waitForEvent('load'); await offer(p).tap(); await loaded
})
await browser.close(); await server.close(); rmSync(site, { recursive: true, force: true })
process.exit(failed ? 1 : 0)
