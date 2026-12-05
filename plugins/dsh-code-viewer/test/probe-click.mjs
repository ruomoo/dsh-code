/** One-off probe: where does a double-click land in a real preview? */
import { chromium } from 'playwright'
const url = process.argv[2]
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', e => console.log('PAGEERROR', e.message))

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

const probe = await page.evaluate(() => {
  const scroller = document.querySelector('.dsh-code-viewer .cm-scroller')
  if (scroller === null) return { error: 'no editor' }
  scroller.scrollTop = 700
  const lines = [...document.querySelectorAll('.dsh-code-viewer .cm-line')]
  const visible = lines.filter(node => {
    const box = node.getBoundingClientRect()
    return box.top > 120 && box.bottom < window.innerHeight - 40
  })
  const target = visible[Math.floor(visible.length / 2)]
  const box = target.getBoundingClientRect()
  const text = target.textContent
  return { text, box: box.toJSON(), scrollTop: scroller.scrollTop }
})
console.log('TARGET', JSON.stringify(probe))

if (probe.error === undefined) {
  await page.mouse.dblclick(probe.box.x + 60, probe.box.y + 8)
  await page.waitForTimeout(300)
  const result = await page.evaluate(() => {
    const selection = window.getSelection()?.toString() ?? ''
    const background = document.querySelector('.dsh-code-viewer .cm-selectionBackground')
    const lineOf = node => {
      const line = node?.closest('.cm-line')
      if (line === null || line === undefined) return null
      return { text: line.textContent, top: Math.round(line.getBoundingClientRect().top) }
    }
    return {
      selection,
      painted: lineOf(background),
      matches: [...document.querySelectorAll('.dsh-code-viewer .cm-selectionMatch')].map(node => ({
        text: node.textContent,
        line: lineOf(node)?.text ?? null,
        color: getComputedStyle(node).backgroundColor,
      })),
      cursor: lineOf(document.querySelector('.dsh-code-viewer .cm-cursor')),
    }
  })
  console.log('RESULT', JSON.stringify(result, null, 1))
  await page.screenshot({ path: '/tmp/probe-click.png' })
}
await browser.close()
