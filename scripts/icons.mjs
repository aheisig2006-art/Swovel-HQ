// Renders the app icons from public/logo.svg. Run after replacing the logo: npm run icons
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
const svg = readFileSync('public/logo.svg', 'utf8')
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
const page = await browser.newPage()
for (const [file, size, scale] of [['icon-192.png', 192, 0.72], ['icon-512.png', 512, 0.72], ['icon-maskable-512.png', 512, 0.56], ['apple-touch-icon.png', 180, 0.68]]) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<style>body{margin:0;height:100vh;display:grid;place-items:center;background:#080E19}svg{width:${scale * 100}vw;height:auto}</style>${svg}`)
  await page.screenshot({ path: `public/${file}` })
}
await browser.close()
