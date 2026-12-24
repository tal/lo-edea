// Reads docs/ideas/ from disk. Knows nothing about Orca.
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Idea } from './protocol.ts'

export const IDEAS_FOLDER = 'docs/ideas'
const MAX_TITLE = 200
const MAX_SUMMARY = 240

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
