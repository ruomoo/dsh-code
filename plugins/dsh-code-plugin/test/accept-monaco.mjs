/** Page acceptance for the optional Monaco renderer against a real DSH host. */
import { chromium } from 'playwright'
const url = process.argv[2]
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', e => errors.push(`pageerror: ${e.message}`))
page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`) })
page.on('response', response => {
  if (response.status() >= 400) errors.push(`${response.status()} ${response.url().slice(0, 120)}`)
})

await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 })
await page.waitForTimeout(1500)
const cont = page.getByRole('button', { name: '继续' })
if (await cont.count()) await cont.first().click()
await page.waitForTimeout(300)
await page.getByText('kwai-realtime-translate', { exact: true }).first().click()
await page.waitForTimeout(700)
await page.getByText('文件树里打开新文件时，总是', { exact: false }).first().click()
await page.waitForTimeout(1800)
await page.getByRole('button', { name: '打开右侧边栏' }).click()
await page.waitForTimeout(1200)
await page.getByRole('tab', { name: '文件' }).click().catch(async () => {
  await page.getByText('工作区文件', { exact: false }).first().click().catch(() => {})
})
await page.waitForTimeout(1000)
for (const dir of ['/rtt-web', '/rtt-web/src']) {
  const button = page.locator(`li[data-files-path$="${dir}"] button`).first()
  if (await button.count()) { await button.click(); await page.waitForTimeout(500) }
}
await page.locator('li[data-files-path$="/rtt-web/src/main.tsx"] button').first().click()
await page.waitForTimeout(2500)

const state = { codes: [] }
const codeMirror = await page.evaluate(() => document.querySelectorAll('.dsh-code-viewer .cm-editor').length)
state.codes.push(`codemirror mounted: ${codeMirror}`)

// Switch the viewer to Monaco through the header dropdown.
const title = page.getByRole('button', { name: 'CodeMirror' }).first()
if (await title.count()) await title.click()
else await page.getByText('CodeMirror', { exact: true }).first().click()
await page.waitForTimeout(400)
await page.getByText('Monaco', { exact: true }).first().click()
await page.waitForTimeout(1000)

for (let i = 0; i < 40 && await page.locator('.dsh-code-viewer .monaco-editor').count() === 0; i += 1) {
  await page.waitForTimeout(500)
}
const monaco = await page.locator('.dsh-code-viewer .monaco-editor').count()
state.codes.push(`monaco mounted: ${monaco}`)
await page.screenshot({ path: '/tmp/dsh-monaco.png' })
console.log(JSON.stringify({ state, errors }, null, 1))
await browser.close()
process.exit(monaco > 0 && errors.length === 0 ? 0 : 1)
