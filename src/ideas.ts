// Reads and writes docs/ideas/ on disk. Knows nothing about Orca.
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Idea } from './protocol.ts'

export const IDEAS_FOLDER = 'docs/ideas'
const MAX_TITLE = 200
const MAX_SUMMARY = 240
const MAX_NEW_TITLE = 80
const MAX_SLUG = 60

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

const titleFromFile = (file: string): string => file.replace(/\.md$/i, '').replaceAll('-', ' ')

export function parseIdea(file: string, content: string): Pick<Idea, 'file' | 'title' | 'summary'> {
  const blocks = content
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const heading = blocks.find((block) => /^# /.test(block))
  const title = heading ? heading.slice(2).trim() : titleFromFile(file)
  // `_Captured <date> via Sort Of (web)._` is a footer, not the idea.
  const summary = blocks.find(
    (block) => !block.startsWith('#') && !block.startsWith('_Captured ') && block !== title
  )
  return { file, title: clip(title, MAX_TITLE), summary: clip(summary ?? '', MAX_SUMMARY) }
}

const isMissing = (error: unknown): boolean =>
  ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException)?.code ?? '')

async function readIdea(folder: string, file: string): Promise<Idea | null> {
  try {
    const path = join(folder, file)
    const [content, { mtimeMs }] = await Promise.all([readFile(path, 'utf8'), stat(path)])
    return { ...parseIdea(file, content), modifiedAt: mtimeMs }
  } catch (error) {
    // Deleted between listing and reading.
    if (isMissing(error)) return null
    throw error
  }
}

/** Newest first; null when the checkout has no docs/ideas/ folder. */
export async function readIdeas(checkout: string): Promise<Idea[] | null> {
  const folder = join(checkout, IDEAS_FOLDER)
  let files: string[]
  try {
    const entries = await readdir(folder, { withFileTypes: true })
    files = entries
      .filter((entry) => entry.isFile() && /\.md$/i.test(entry.name) && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
  const ideas = await Promise.all(files.map((file) => readIdea(folder, file)))
  return ideas
    .filter((idea) => idea !== null)
    .sort((a, b) => b.modifiedAt - a.modifiedAt || a.file.localeCompare(b.file))
}

/** At most `max` characters, cut between words when there is a gap to cut at. */
function firstWords(text: string, max: number, gap: string): string {
  if (text.length <= max) return text
  const end = text.lastIndexOf(gap, max)
  return text.slice(0, end > 0 ? end : max)
}

function slugOf(text: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[\p{M}'’]/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
  return firstWords(slug, MAX_SLUG, '-') || 'idea'
}

export type NewIdeaOptions = {
  /** Markdown to keep as is, in place of repeating the text under the heading. */
  details?: string
  via?: string
  at?: Date
}

/** The same shape Sort Of writes: heading, full text, `_Captured ..._` footer. */
export function formatIdea(text: string, { details, via = 'Lo-Edea', at = new Date() }: NewIdeaOptions = {}): string {
  const title = firstWords(text, MAX_NEW_TITLE, ' ')
  const date = at.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
  // Node puts a narrow no-break space before AM/PM.
  const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ')
  const shortened = title !== text
  const more = details?.trim()
  // A shortened heading loses words, so the full text stays even when there are details.
  const body = more ? (shortened ? `${text}\n\n${more}` : more) : text
  return `# ${title}${shortened ? '…' : ''}\n\n${body}\n\n_Captured ${date} at ${time} via ${via}._\n`
}

/** Writes a new idea and returns its file name; never overwrites an existing one. */
export async function addIdea(checkout: string, input: string, options?: NewIdeaOptions): Promise<string> {
  const text = input.replace(/\s+/g, ' ').trim()
  if (!text) throw Object.assign(new Error('the idea is empty'), { code: 'invalid_params' })
  const folder = join(checkout, IDEAS_FOLDER)
  await mkdir(folder, { recursive: true })
  const slug = slugOf(text)
  for (let copy = 1; ; copy++) {
    const file = copy === 1 ? `${slug}.md` : `${slug}-${copy}.md`
    try {
      await writeFile(join(folder, file), formatIdea(text, options), { flag: 'wx' })
      return file
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}
