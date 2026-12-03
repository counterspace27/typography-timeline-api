// Renders scripts/share/og-image.html to frontend/og-image.png at 1200×630.
// Needs Playwright with Chromium (npx playwright install chromium) and network for Google Fonts.
import { createRequire } from 'node:module'
// require() so a globally installed Playwright works too (NODE_PATH=$(npm root -g))
const { chromium } = createRequire(import.meta.url)('playwright')
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
await page.goto('file://' + path.join(here, 'og-image.html'), { waitUntil: 'networkidle' })
await page.evaluate(() => document.fonts.ready)
await page.screenshot({ path: path.join(here, '../../frontend/og-image.png') })
await browser.close()
console.log('Wrote frontend/og-image.png')
