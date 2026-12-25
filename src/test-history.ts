// For the tests only: reads an idea file's history back with a real YAML parser, apart from the rest of the file.
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

// Not a plain import: Orca allows those only in the test files themselves.
const { parse } = createRequire(import.meta.url)('yaml') as typeof import('yaml')

export type ReadEntry = { at: string; event: string; via?: string; emojis?: string; from?: string; note?: string }

/** `rest` is the file without its `history:`, and without the front matter if that held nothing else. */
export function splitHistory(content: string): { history: ReadEntry[]; rest: string } {
  const front = /^\uFEFF?---\r?\n([\s\S]*?)---\r?\n/.exec(content)
  const history = front ? ((parse(front[1]!) as { history?: ReadEntry[] } | null)?.history ?? []) : []
  if (history.length === 0) return { history, rest: content }
  const rest = content.replace(/^history:.*\r?\n(?:[ -].*\r?\n)*?(?=---|\S)/m, '').replace(/^(\uFEFF?)---\r?\n---\r?\n/, '$1')
  return { history, rest }
}

export const readHistory = async (path: string) => splitHistory(await readFile(path, 'utf8'))

/** Each entry without its time. */
export const eventsOf = (history: ReadEntry[]) => history.map(({ at, ...entry }) => entry)
