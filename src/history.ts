// What happened to an idea, kept in its own file: one line per event under `history:` in the front matter. It is a
// record only. What state an idea is in now comes from src/states.ts, never from here.
import { constants } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

export type HistoryEvent =
  | 'captured'
  | 'emojis'
  | 'refine'
  | 'send'
  | 'building'
  | 'ready'
  | 'normal'
  /** Its agent ended while it was `building`. */
  | 'stopped'
  | 'renamed'
  | 'archived'
  | 'done'

export type HistoryEntry = {
  event: HistoryEvent
  /** Now, unless said otherwise. */
  at?: Date
  /** What an idea was captured with. */
  via?: string
  emojis?: string
  /** The file name before a rename. */
  from?: string
  /** An agent's own words. */
  note?: string
}

/** Hears why an entry was not written. That never stops what the entry is about. */
export type Log = (line: string) => void

/** The byte order mark, the opening `---`, what is between, and the closing `---`. */
const FRONT_MATTER = /^(\uFEFF?)(?:(---(\r?\n))((?:[\s\S]*?\r?\n)??)(---(?:\r?\n|$)))?/

/** Where the idea starts, after any byte order mark and front matter. */
export const startOf = (content: string): number => FRONT_MATTER.exec(content)![0].length

const pad = (value: number): string => String(value).padStart(2, '0')

/** Local time to the second, with its offset from UTC: both readable and exact. */
function timestamp(at: Date): string {
  const offset = -at.getTimezoneOffset()
  const zone = `${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  const date = [at.getFullYear(), pad(at.getMonth() + 1), pad(at.getDate())].join('-')
  return `${date}T${[at.getHours(), at.getMinutes(), at.getSeconds()].map(pad).join(':')}${zone}`
}

/** On one line, in double quotes: those mean the same in YAML as in JSON. */
const quote = (text: string): string => JSON.stringify(text.replace(/[\s\p{Cc}]+/gu, ' ').trim())

function formatEntry({ event, at = new Date(), via, emojis, from, note }: HistoryEntry): string {
  const texts = Object.entries({ via, emojis, from, note }).filter((field) => field[1] !== undefined)
  const fields = [`at: ${timestamp(at)}`, `event: ${event}`, ...texts.map(([name, text]) => `${name}: ${quote(text!)}`)]
  return `- { ${fields.join(', ')} }`
}

/** When an event last happened, from an entry as `formatEntry` writes it; null without one. */
export function lastTimeOf(content: string, event: HistoryEvent): number | null {
  const inside = FRONT_MATTER.exec(content)![4] ?? ''
  const entries = inside.matchAll(/^ *- \{ at: ([^\s,]+), event: (\w+)(?=[ ,])/gm)
  const times = [...entries].filter((entry) => entry[2] === event).map((entry) => Date.parse(entry[1]!))
  return times.filter((time) => !Number.isNaN(time)).at(-1) ?? null
}

/** For an idea from before there was history: its `_Captured … via …._` line, which has local time to the minute. */
function capturedIn(content: string): HistoryEntry[] {
  const lines = content.slice(startOf(content)).matchAll(/^_Captured (\w+ \d{1,2}, \d{4}) at (\d{1,2}:\d{2}\s[AP]M) via (.+)\._\s*$/gm)
  const last = [...lines].at(-1)
  if (!last) return []
  const at = new Date(`${last[1]} ${last[2]!.replace(/\s/, ' ')}`)
  return Number.isNaN(at.getTime()) ? [] : [{ event: 'captured', at, via: last[3]! }]
}

/** Adds an entry after the others. Everything else stays as it is; fails on front matter it cannot add to safely. */
export function withEntry(content: string, entry: HistoryEntry): string {
  const [whole, mark, opening, frontNewline, inside = '', closing] = FRONT_MATTER.exec(content)!
  const newline = frontNewline ?? (content.includes('\r\n') ? '\r\n' : '\n')
  const lines = inside.split(/\r?\n/).slice(0, -1)
  const first = (): HistoryEntry[] => (entry.event === 'captured' ? [entry] : [...capturedIn(content), entry])

  const keys = lines.filter((line) => /^[^\s#-]/.test(line))
  if (keys.some((line) => !/^[^:]+:(?:\s|$)/.test(line)) || (keys.length === 0 && lines.some((line) => line.trim()))) {
    throw new Error('its front matter is not a list of keys')
  }
  const insert = (index: number, entries: string[]): string[] => [...lines.slice(0, index), ...entries, ...lines.slice(index)]
  const key = lines.findIndex((line) => /^(?:history|"history"|'history')\s*:/.test(line))
  const added = ((): string[] => {
    if (key === -1) return [...lines, 'history:', ...first().map((one) => `  ${formatEntry(one)}`)]
    if (!/:\s*(?:#.*)?$/.test(lines[key]!)) throw new Error('its `history:` is not a list with one entry per line')
    // Up to the next key. A list can be indented as much as its key, so a dash does not start one.
    const next = lines.findIndex((line, index) => index > key && /^[^\s#-]/.test(line))
    const block = lines.slice(key + 1, next === -1 ? undefined : next)
    const entries = block.filter((line) => line.trim() && !line.trim().startsWith('#'))
    if (entries.length === 0) return insert(key + 1, first().map((one) => `  ${formatEntry(one)}`))
    const indent = /^( *)- /.exec(entries[0]!)?.[1]
    const belongs = (line: string): boolean => line.startsWith(`${indent}- `) || line.startsWith(`${indent}  `)
    if (indent === undefined || !entries.every(belongs)) {
      throw new Error('its `history:` is not a list with one entry per line')
    }
    return insert(key + 1 + block.lastIndexOf(entries.at(-1)!) + 1, [`${indent}${formatEntry(entry)}`])
  })()

  const front = added.map((line) => `${line}${newline}`).join('')
  return `${mark}${opening ?? `---${newline}`}${front}${closing ?? `---${newline}`}${content.slice(whole.length)}`
}

/** As `withEntry`, but leaves the content as it is when it cannot add the entry. */
export function tryEntry(content: string, entry: HistoryEntry, log: Log): string {
  try {
    return withEntry(content, entry)
  } catch (error) {
    log(`${entry.event} is not in the history: ${error instanceof Error ? error.message : String(error)}`)
    return content
  }
}

/** Lets `open` lock a file, for all who ask for a lock too. Only macOS can, and Node has no names for these. */
const LOCK = process.platform === 'darwin' ? { shared: 0x10, exclusive: 0x20 } : { shared: 0, exclusive: 0 }
/** An edit takes a few milliseconds. */
const LOCK_LIMIT_MS = 2_000

/** Asks again and again, because an `open` that waits keeps a thread that the one before it may need to finish. */
async function openLocked(path: string, flags: number, lock: number): Promise<FileHandle> {
  for (const deadline = Date.now() + LOCK_LIMIT_MS; ; await sleep(3)) {
    try {
      return await open(path, flags | lock | constants.O_NONBLOCK)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EAGAIN' || Date.now() > deadline) throw error
    }
  }
}

/** The file and its times, never halfway through an edit by `editInPlace`. */
export async function readSteady(path: string): Promise<{ content: string; mtimeMs: number; ctimeMs: number }> {
  const handle = await openLocked(path, constants.O_RDONLY, LOCK.shared)
  try {
    const content = await handle.readFile('utf8')
    const { mtimeMs, ctimeMs } = await handle.stat()
    return { content, mtimeMs, ctimeMs }
  } finally {
    await handle.close()
  }
}

/**
 * Changes a file from what it holds right now, so nothing typed a moment ago is lost, and keeps its modified time,
 * which the list is sorted by. `change` may only make it longer.
 */
export async function editInPlace(path: string, change: (content: string) => string): Promise<void> {
  // Opened for changes only, so an idea that is gone does not come back.
  const handle = await openLocked(path, constants.O_RDWR, LOCK.exclusive)
  try {
    const { atimeMs, mtimeMs } = await handle.stat()
    const before = await handle.readFile()
    const content = before.toString('utf8')
    if (!Buffer.from(content).equals(before)) throw new Error('it is not UTF-8 text')
    const after = change(content)
    if (after === content) return
    await handle.write(Buffer.from(after), 0, null, 0)
    await handle.utimes(atimeMs / 1000, mtimeMs / 1000)
  } finally {
    await handle.close()
  }
}

/** Never fails: what the entry is about has happened already. An idea that is gone needs no entry. */
export async function logEvent(path: string, entry: HistoryEntry, log: Log): Promise<void> {
  try {
    await editInPlace(path, (content) => tryEntry(content, entry, log))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    log(`${entry.event} is not in the history: ${error instanceof Error ? error.message : String(error)}`)
  }
}
