/** One-off probe: is the CodeMirror selection layer actually painted? */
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

const target = await page.evaluate(() => {
  const lines = [...document.querySelectorAll('.dsh-code-viewer .cm-line')]
  const visible = lines.filter(node => {
    const box = node.getBoundingClientRect()
    return box.top > 140 && box.bottom < window.innerHeight - 180
  })
  const line = visible[Math.floor(visible.length / 2)]
  if (line === undefined) return null
  const box = line.getBoundingClientRect()
  return { text: line.textContent, x: box.x + 70, y: box.y + box.height / 2 }
})
console.log('TARGET', JSON.stringify(target))

await page.mouse.dblclick(target.x, target.y)
await page.waitForTimeout(400)

const report = await page.evaluate(() => {
  const bg = document.querySelector('.dsh-code-viewer .cm-selectionBackground')
  const layer = document.querySelector('.dsh-code-viewer .cm-selectionLayer')
  const rect = node => { const b = node.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) } }
  const style = bg === null ? null : getComputedStyle(bg)
  const hit = bg === null ? null : (() => {
    const b = bg.getBoundingClientRect()
    const el = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
    return el === null ? null : `${el.tagName}.${String(el.className).slice(0, 40)}`
  })()
  return {
    native: window.getSelection()?.toString() ?? '',
    bg: style === null ? null : {
      color: style.backgroundColor, rect: rect(bg), opacity: style.opacity, zIndex: style.zIndex,
      display: style.display, visibility: style.visibility,
    },
    layer: layer === null ? null : { ...rect(layer), zIndex: getComputedStyle(layer).zIndex, contain: getComputedStyle(layer).contain },
    hit,
    cursor: document.querySelectorAll('.dsh-code-viewer .cm-cursor').length,
  }
})
console.log('REPORT', JSON.stringify(report, null, 1))
await page.screenshot({ path: '/tmp/probe-selection.png' })
const clip = await page.evaluate(() => {
  const bg = document.querySelector('.dsh-code-viewer .cm-selectionBackground')
  if (bg === null) return null
  const b = bg.getBoundingClientRect()
  return { x: Math.floor(b.x), y: Math.floor(b.y), width: Math.max(1, Math.ceil(b.width)), height: Math.max(1, Math.ceil(b.height)) }
})
if (clip !== null) {
  const variants = {
    base: '',
    inlineClear: '',
    inlineRed: '',
  }
  for (const [name, css] of Object.entries(variants)) {
    await page.evaluate((rules) => {
      let el = document.getElementById('probe-style')
      if (el === null) { el = document.createElement('style'); el.id = 'probe-style'; document.head.appendChild(el) }
      el.textContent = rules
    }, css)
    const contentInfo = await page.evaluate(() => {
      const node = document.querySelector('.dsh-code-viewer .cm-content')
      if (node === null) return null
      const s = getComputedStyle(node)
      return { bg: s.backgroundColor, bgImage: s.backgroundImage, position: s.position, z: s.zIndex, opacity: s.opacity }
    })
    if (name === 'base') console.log('CONTENT', JSON.stringify(contentInfo))
    await page.evaluate((variant) => {
      const bg = document.querySelector('.dsh-code-viewer .cm-selectionBackground')
      if (bg !== null) bg.style.backgroundColor = '#ff0000'
      const content = document.querySelector('.dsh-code-viewer .cm-content')
      if (content !== null && variant === 'inlineClear') content.style.background = 'transparent'
      if (content !== null && variant === 'inlineRed') content.style.background = '#00ff00'
    }, name)
    await page.waitForTimeout(120)
    await page.screenshot({ path: `/tmp/probe-${name}.png`, clip })
    const stats = await page.evaluate(() => {
      const bg = document.querySelector('.dsh-code-viewer .cm-selectionBackground')
      const b = bg.getBoundingClientRect()
      return { rect: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)], inline: bg.getAttribute('style') }
    })
    console.log('VARIANT', name, JSON.stringify(stats))
  }
  console.log('CLIP', JSON.stringify(clip))
  const stack = await page.evaluate(() => {
    const bg = document.querySelector('.dsh-code-viewer .cm-selectionBackground')
    const b = bg.getBoundingClientRect()
    const chain = []
    let node = bg
    while (node !== null && node !== document.documentElement) {
      const s = getComputedStyle(node)
      chain.push({
        node: node.tagName + '.' + String(node.className).split(' ').filter(c => c && !c.startsWith('ͼ')).join('.'),
        bg: s.backgroundColor, z: s.zIndex, pos: s.position, contain: s.contain, opacity: s.opacity,
      })
      node = node.parentElement
    }
    return { chain, at: [...document.elementsFromPoint(b.x + b.width / 2, b.y + b.height / 2)].map(n => n.tagName + '.' + String(n.className).split(' ').filter(c => c && !c.startsWith('ͼ')).join('.')) }
  })
  console.log('STACK', JSON.stringify(stack, null, 1))
}
await browser.close()
