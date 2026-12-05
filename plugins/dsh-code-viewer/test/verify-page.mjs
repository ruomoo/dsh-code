import { chromium } from 'playwright'

const url = process.argv[2]
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const errors = []
page.on('pageerror', e => errors.push(`pageerror: ${e.message}`))
page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`) })

const response = await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 })
await page.waitForTimeout(2500)

const info = await page.evaluate(() => ({
  title: document.title,
  styles: document.querySelectorAll('style[data-code-viewer]').length,
  theme: document.querySelectorAll('style[data-code-viewer-theme]').length,
  boot: typeof window.__DSH_BOOT__,
  loader: typeof window.__ModuleLoader__,
  body: document.body?.innerText?.slice(0, 200) ?? '',
}))
console.log(JSON.stringify({ status: response?.status(), info, errors }, null, 2))
await browser.close()
