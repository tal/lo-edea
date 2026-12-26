// Takes a picture of the panel in each of src/panel/scenes.ts, light, dark, wide and narrow, in a hidden Chrome that is served
// the page the way Orca does. `orca plugin shot` only shows the panel as it is now: it cannot press anything in HTML.
//   bun run shots              all scenes, to .orca/shots/scenes/
//   bun run shots menu done    only these
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { stripTypeScriptTypes } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scenes } from '../src/panel/scenes.ts'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SRC = fileURLToPath(new URL('../src', import.meta.url))
const OUT = fileURLToPath(new URL('../.orca/shots/scenes', import.meta.url))
const MAX_HEIGHT = 900

/** Orca's own light and dark, read from its app (1.4.321). */
const THEMES = {
  light: {
    background: '#fff', foreground: '#0a0a0a', card: '#fff', 'card-foreground': '#0a0a0a', popover: '#fff', 'popover-foreground': '#0a0a0a',
    primary: '#171717', 'primary-foreground': '#fafafa', secondary: '#f5f5f5', 'secondary-foreground': '#171717', muted: '#f5f5f5', 'muted-foreground': '#696969',
    accent: '#f5f5f5', 'accent-foreground': '#171717', destructive: '#e40014', 'destructive-foreground': '#fff', border: '#e5e5e5', input: '#e5e5e5', ring: '#a1a1a1'
  },
  dark: {
    background: '#0a0a0a', foreground: '#f0f0f0', card: '#171717', 'card-foreground': '#f0f0f0', popover: '#171717', 'popover-foreground': '#f0f0f0',
    primary: '#e5e5e5', 'primary-foreground': '#171717', secondary: '#262626', 'secondary-foreground': '#f0f0f0', muted: '#262626', 'muted-foreground': '#acacac',
    accent: '#404040', 'accent-foreground': '#f0f0f0', destructive: '#ff6568', 'destructive-foreground': '#450a0a', border: '#ffffff12', input: '#ffffff26', ring: '#737373'
  }
}
type Theme = keyof typeof THEMES
const LOOKS: { name: string; theme: Theme; width: number }[] = [
  { name: 'light', theme: 'light', width: 320 },
  { name: 'dark', theme: 'dark', width: 320 },
  { name: 'wide', theme: 'dark', width: 440 },
  { name: 'narrow', theme: 'dark', width: 200 }
]

/** What Orca allows an HTML panel. */
const POLICY =
  "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "font-src 'self' data:; connect-src 'self' data: blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"

/** What Orca puts in front of the page, with a stand-in for `orca`. */
const before = (scene: string, theme: Theme): string => `<!doctype html>
<html class="${theme}"><head><meta charset="utf-8">
<style>:root{${Object.entries(THEMES[theme]).map(([name, value]) => `--orca-${name}:${value}`).join(';')};--orca-radius:.625rem;--orca-font-sans:Geist,system-ui,sans-serif}</style>
<script type="module">
import { fakeOrca, handsOn } from './fake-orca.ts'
import { propsOf, scenes } from './scenes.ts'
const scene = scenes[${JSON.stringify(scene)}]
const { requests, saved } = propsOf(scene)
localStorage.clear()
for (const [key, text] of Object.entries(saved)) localStorage.setItem(key, text)
window.orca = fakeOrca(requests).orca
window.act = () => scene.act?.(handsOn(document.getElementById('panel')))
</script></head>
`
const TYPES: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.ts': 'text/javascript', '.woff2': 'font/woff2' }

const server = createServer(async (request, response) => {
  const { pathname, searchParams } = new URL(request.url!, 'http://localhost')
  // Chrome asks for this by itself.
  if (pathname === '/favicon.ico') return void response.writeHead(204).end()
  try {
    if (pathname.includes('..')) throw new Error('outside src/')
    const file = await readFile(join(SRC, pathname))
    const type = extname(pathname)
    response.setHeader('content-type', TYPES[type] ?? 'application/octet-stream')
    response.setHeader('content-security-policy', POLICY)
    if (type === '.html') response.end(before(searchParams.get('scene')!, searchParams.get('theme') as Theme) + file.toString())
    else response.end(type === '.ts' ? stripTypeScriptTypes(file.toString()) : file)
  } catch {
    response.writeHead(404).end()
  }
})

type Send = (method: string, params?: object) => Promise<any>

/** Drives one page through Chrome's debugging protocol. `problems` is what the page threw or was refused. */
async function openChrome(profile: string) {
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'])
  const address = await new Promise<string>((resolve, reject) => {
    let said = ''
    chrome.stderr.on('data', (data) => {
      said += data
      const found = /DevTools listening on (ws:\S+)/.exec(said)
      if (found) resolve(found[1]!)
    })
    chrome.once('error', reject)
    chrome.once('exit', () => reject(new Error(`Chrome stopped: ${said}`)))
  })
  const pages = (await (await fetch(`http://${new URL(address).host}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[]
  const socket = new WebSocket(pages.find(({ type }) => type === 'page')!.webSocketDebuggerUrl)
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }))
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
  const problems: string[] = []
  let loaded = (): void => {}
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error, method, params } = JSON.parse(String(data))
    if (error) waiting.get(id)?.reject(new Error(error.message))
    else waiting.get(id)?.resolve(result)
    if (method === 'Page.loadEventFired') loaded()
    if (method === 'Runtime.exceptionThrown') problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
    if (method === 'Log.entryAdded' && params.entry.level === 'error') problems.push(params.entry.text)
  })
  let last = 0
  const send: Send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      waiting.set(++last, { resolve, reject })
      socket.send(JSON.stringify({ id: last, method, params }))
    })
  for (const domain of ['Page', 'Runtime', 'Log']) await send(`${domain}.enable`)
  const run = async (expression: string): Promise<any> => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }
  const visit = async (url: string): Promise<void> => {
    const done = new Promise<void>((resolve) => (loaded = resolve))
    await send('Page.navigate', { url })
    await done
  }
  return { send, run, visit, problems, close: () => new Promise((resolve) => (chrome.removeAllListeners('exit'), chrome.once('exit', resolve), chrome.kill())) }
}

const PAINTED = 'document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))'

const wanted = process.argv.slice(2)
const unknown = wanted.filter((name) => !(name in scenes))
if (unknown.length > 0) throw new Error(`no scene ${unknown.join(', ')}; there are ${Object.keys(scenes).join(', ')}`)

await mkdir(OUT, { recursive: true })
const profile = await mkdtemp(join(tmpdir(), 'lo-edea-shots-'))
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address() as AddressInfo
const chrome = await openChrome(profile)
try {
  for (const scene of wanted.length > 0 ? wanted : Object.keys(scenes)) {
    for (const { name, theme, width } of LOOKS) {
      await chrome.send('Emulation.setDeviceMetricsOverride', { width, height: 480, deviceScaleFactor: 2, mobile: false })
      await chrome.visit(`http://127.0.0.1:${port}/panel/index.html?scene=${scene}&theme=${theme}`)
      await chrome.run(`${PAINTED}.then(() => act()).then(() => ${PAINTED})`)
      // A real resize closes the menu, so that one keeps the height it has.
      if (!scene.endsWith('menu')) {
        const height = Math.min(MAX_HEIGHT, await chrome.run('document.body.scrollHeight'))
        await chrome.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
      }
      const { data } = await chrome.send('Page.captureScreenshot')
      const path = join(OUT, `${scene}-${name}.png`)
      await writeFile(path, Buffer.from(data, 'base64'))
      const wide = await chrome.run('document.documentElement.scrollWidth')
      if (wide > width) chrome.problems.push(`wider than the panel: ${wide} of ${width} px`)
      console.log(path, ...chrome.problems.splice(0).map((problem) => `\n  problem: ${problem}`))
    }
  }
} finally {
  await chrome.close()
  server.close()
  // Chrome's helpers can still write there for a moment after it is gone.
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
