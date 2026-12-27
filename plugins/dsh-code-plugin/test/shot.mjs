/**
 * Render the symbol menu once and save a screenshot, for eyeballing the popup
 * against an editor's own widget. Not part of `pnpm test`.
 */
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

const html = `<!doctype html><html><body style="margin:0;background:#1e1e1e">
<div id="frame" style="display:flex;flex-direction:column;height:444px;width:1518px;background:#1e1e1e">
  <div id="hdr" style="display:flex;align-items:center;height:38px;padding-left:16px;color:#ccc;font:13px -apple-system"></div>
  <div data-textpreview-content style="flex:1;min-height:0"><div id="mount" style="height:100%"></div></div>
</div></body></html>`

const source = `"""Fixture."""
import os


def _load_pcm(path):
    return open(path, 'rb').read()


def transcribe_pcm(pcm, lang="zh"):
    return pcm


class Worker:
    def _recv(self, payload):
        return payload

    def _run_batch(self, items):
        return items

    def _save_csv(self, rows):
        pass

    def _save_ckpt(self, state):
        pass

    @property
    def worker(self):
        return self

    def main(self):
        return _load_pcm("x")
`

const server = createServer((req, res) => {
  if (req.url === '/') {
    res.setHeader('content-type', 'text/html')
    res.end(html)
    return
  }
  res.statusCode = 404
  res.end()
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1518, height: 444 }, colorScheme: 'dark' })
await page.goto(origin)
await page.evaluate(() => {
  document.body.dataset.dsDarkTheme = ''
  window.__loader = { factories: {} }
  window.__ModuleLoader__ = { load({ id, factory }) { window.__loader.factories[id] = factory } }
})
await page.addScriptTag({ path: join(root, 'test/react.bundle.js') })
await page.addScriptTag({ path: join(root, 'dist/client.js') })

await page.evaluate(async (text) => {
  const factory = window.__loader.factories['dsh-code-plugin']
  const React = window.__TEST__.React
  const module = factory(spec => {
    if (spec === 'react') return React
    if (spec === 'react-dom/client') return { createRoot: window.__TEST__.createRoot }
    throw new Error(`unexpected require ${spec}`)
  })
  const captured = {}
  const ctx = {
    effect: fn => fn(),
    inject: (_deps, callback) => callback(ctx),
    locale: { register: () => () => {}, bind: () => key => key },
    documentPreviews: { register: (d) => { if (captured.definition === undefined) captured.definition = d; return () => {} } },
    slots: {
      inject: (_o, cb) => cb(),
      register: (options, Component) => { if (captured.Body === undefined && options.key === 'dsh-code-plugin/code') captured.Body = Component; return () => {} },
      registerFactory: () => () => {},
    },
    sidebarRight: { openResource: () => {} },
    sidebarRightTabs: { register: () => () => {} },
    remote: { workspaceFiles: { list: async () => ({ ok: true, value: { entries: [], truncated: false } }) } },
  }
  module.apply(ctx)
  const root = window.__TEST__.createRoot(document.getElementById('mount'))
  root.render(React.createElement(captured.Body, {
    content: { kind: 'text', text, pages: [{ offset: 1, text, lines: text.split('\n').length }], eof: true },
    wrap: false,
    resourceAddress: 'dsh-resource://file/session/s1/rtt-eval/app/dataset/search/transcribe_infer.py',
    scrollportRef: () => {},
    useTabInfo: () => ({ tab: { navigation: { address: '', revision: 1, params: {} } } }),
    t: key => key,
    openResource: () => {},
  }))
  await new Promise(resolve => setTimeout(resolve, 1500))
  document.querySelector('.cv-crumbs .cv-seg-file')?.click()
  await new Promise(resolve => setTimeout(resolve, 300))
}, source)

await page.screenshot({ path: join(root, 'test/menu.png') })
await browser.close()
server.close()
console.log('saved test/menu.png')
