/**
 * Page acceptance against a real DSH host: opens a workspace file through the
 * Files panel and checks the CodeMirror takeover plus M1–M3 gestures.
 */
import { chromium } from 'playwright'
const url = process.argv[2]
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', e => errors.push(`pageerror: ${e.message}`))
page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`) })
const api = []
page.on('response', async response => {
  const url = response.url()
  if (!url.includes('/plugin/code-viewer/')) return
  let body = ''
  try { body = (await response.text()).slice(0, 160) } catch {}
  api.push({ url: url.split('?')[0].replace(/^https?:\/\/[^/]+/, ''), query: url.split('?')[1] ?? '', status: response.status(), body })
})

const result = { steps: [] }
const step = (name, pass, detail) => result.steps.push({ name, pass: Boolean(pass), detail })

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

const expand = async path => {
  const button = page.locator(`li[data-files-path$="${path}"] button`).first()
  if (await button.count()) { await button.click(); await page.waitForTimeout(500) }
  return button.count()
}
step('files tree opened', await page.locator('li[data-files-path]').count() > 0)
await expand('/rtt-web')
await expand('/rtt-web/src')
const fileRow = page.locator('li[data-files-path$="/rtt-web/src/main.tsx"] button').first()
step('main.tsx reachable in tree', await fileRow.count() > 0)
await fileRow.click()
await page.waitForTimeout(2500)

const mounted = await page.evaluate(() => ({
  root: document.querySelectorAll('.dsh-code-viewer').length,
  cm: document.querySelectorAll('.dsh-code-viewer .cm-editor').length,
  tabs: [...document.querySelectorAll('[role="tab"]')].map(el => (el.textContent ?? '').trim().slice(0, 24)),
}))
step('code viewer mounted in a preview tab', mounted.root > 0 && mounted.cm > 0, JSON.stringify(mounted))
await page.screenshot({ path: '/tmp/dsh-accept.png' })

// M1: cmd+click `App` at line 19 of rtt-web/src/main.tsx.
const clicked = await page.evaluate(() => {
  const lines = [...document.querySelectorAll('.dsh-code-viewer .cm-line')]
  const line = lines.find(node => node.textContent.includes('<App'))
  if (!line) return { found: false }
  const box = line.getBoundingClientRect()
  const app = [...line.querySelectorAll('span')].find(node => node.textContent === 'App') ?? line
  const rect = app.getBoundingClientRect()
  app.dispatchEvent(new MouseEvent('click', {
    bubbles: true, clientX: rect.left + 4, clientY: rect.top + 4, metaKey: true,
  }))
  return { found: true, tabsBefore: [...document.querySelectorAll('[role="tab"]')].length }
})
await page.waitForTimeout(5000)
const afterJump = await page.evaluate(() => ({
  tabs: [...document.querySelectorAll('[role="tab"]')].map(el => (el.textContent ?? '').trim().slice(0, 24)),
  tip: document.querySelector('.dsh-code-viewer .cv-tip')?.textContent ?? null,
}))
step('cmd+click opened a definition tab', afterJump.tabs.some(name => name.includes('App.tsx')), JSON.stringify({ clicked, afterJump }))

// M2: hover a symbol in the App.tsx tab the jump just opened.
const hovered = await page.evaluate(() => {
  const line = [...document.querySelectorAll('.dsh-code-viewer .cm-line')].find(node => node.textContent.includes('isLoggedIn'))
  if (!line) return false
  const box = line.getBoundingClientRect()
  const token = [...line.querySelectorAll('span')].find(node => node.textContent === 'isLoggedIn') ?? line
  const rect = token.getBoundingClientRect()
  token.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: rect.left + 4, clientY: rect.top + 5 }))
  return true
})
await page.waitForTimeout(1600)
const tip = await page.evaluate(() => [...document.querySelectorAll('.dsh-code-viewer .cv-tip')].map(node => node.textContent))
step('hover tooltip rendered', tip.some(text => text && text.length > 0), JSON.stringify({ hovered, tip }))

// M2: alt+click lists references.
const altClicked = await page.evaluate(() => {
  const line = [...document.querySelectorAll('.dsh-code-viewer .cm-line')].find(node => node.textContent.includes('isLoggedIn'))
  if (!line) return false
  const box = line.getBoundingClientRect()
  const token = [...line.querySelectorAll('span')].find(node => node.textContent === 'isLoggedIn') ?? line
  const rect = token.getBoundingClientRect()
  token.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: rect.left + 4, clientY: rect.top + 5, altKey: true }))
  return true
})
await page.waitForTimeout(2000)
const refs = await page.evaluate(() => [...document.querySelectorAll('.dsh-code-viewer .cv-refs a')].map(node => node.textContent))
step('references panel listed targets', refs.length > 0, `${refs.length}: ${refs.slice(0, 3).join(' | ')}`)

// M3: outline lists symbols of the current file.
const outline = await page.evaluate(() => {
  const button = [...document.querySelectorAll('.dsh-code-viewer .cv-button')].find(node => node.textContent === '大纲' || node.textContent === 'outline')
  button?.click()
  return button !== undefined
})
await page.waitForTimeout(600)
const symbols = await page.evaluate(() => [...document.querySelectorAll('.dsh-code-viewer .cv-outline button')].map(node => node.textContent).slice(0, 8))
step('outline lists symbols', symbols.length > 0, `${symbols.length}: ${symbols.join(' | ')}`)

await page.screenshot({ path: '/tmp/dsh-accept2.png' })
console.log(JSON.stringify({ steps: result.steps, api, errors }, null, 1))
await browser.close()
const failed = result.steps.filter(s => !s.pass)
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1)
