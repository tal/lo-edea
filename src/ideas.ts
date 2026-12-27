// Reads and writes docs/ideas/ on disk. Knows nothing about Orca.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { link, mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { commitIdea } from './commits.ts'
import { splitEmoji } from './emoji.ts'
import { editInPlace, lastTimeOf, logEvent, readSteady, startOf, tryEntry, type HistoryEntry, type Log } from './history.ts'
import { isLongName, pickEmoji, pickName, plainSlug, slugKey, type IdeaText, type Naming } from './naming.ts'
import { slugOf, type DoneIdea, type Idea } from './protocol.ts'
import { setState } from './states.ts'

export const IDEAS_FOLDER = 'docs/ideas'
/** Both inside docs/ideas/, where `readIdeas` does not look. */
const ARCHIVE_FOLDER = 'archive'
export const DONE_FOLDER = 'done'
const MAX_TITLE = 200
const MAX_SUMMARY = 240
const MAX_NEW_TITLE = 80

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

const titleFromFile = (file: string): string => file.replace(/\.md$/i, '').replaceAll('-', ' ')

/** The first `# ` line that starts a paragraph; `end` is right after its last word. */
function findHeading(content: string): { text: string; start: number; end: number } | null {
  const from = startOf(content)
  const match = /(?<=^|\n[^\S\n]*\n)\s*# [^\r\n]*[^\s]/.exec(content.slice(from))
  if (!match) return null
  const start = from + match.index
  return { text: match[0].trim().slice(2).trim(), start, end: start + match[0].length }
}

/** The title and the paragraphs under it, each on one line and at full length. */
function readBlocks(file: string, content: string): { title: string; emoji: string; body: string[] } {
  const heading = findHeading(content)
  const from = startOf(content)
  const rest = heading ? [content.slice(from, heading.start), content.slice(heading.end)] : [content.slice(from)]
  return {
    ...splitEmoji(heading ? heading.text.replace(/\s+/g, ' ') : titleFromFile(file)),
    body: rest
      .flatMap((part) => part.split(/\r?\n\s*\r?\n/))
      .map((block) => block.replace(/\s+/g, ' ').trim())
      // `_Captured <date> via Sort Of (web)._` is a footer, not the idea.
      .filter((block) => block && !block.startsWith('_Captured '))
  }
}

export function parseIdea(file: string, content: string): Omit<Idea, 'modifiedAt'> {
  const { title, emoji, body } = readBlocks(file, content)
  const summary = body.find((block) => !block.startsWith('#') && splitEmoji(block).title !== title)
  return { file, title: clip(title, MAX_TITLE), emoji, summary: clip(summary ?? '', MAX_SUMMARY) }
}

const isMissing = (error: unknown): boolean =>
  ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException)?.code ?? '')

type IdeaFile = Awaited<ReturnType<typeof readSteady>>

/** Every Markdown file directly in a folder; null when there is no such folder. */
async function readFolder<T>(folder: string, parse: (file: string, read: IdeaFile) => T): Promise<T[] | null> {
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
  const ideas = await Promise.all(
    files.map(async (file) => {
      try {
        return [parse(file, await readSteady(join(folder, file)))]
      } catch (error) {
        // Deleted between listing and reading.
        if (isMissing(error)) return []
        throw error
      }
    })
  )
  return ideas.flat()
}

/** Newest first; null when the checkout has no docs/ideas/ folder. */
export async function readIdeas(checkout: string): Promise<Idea[] | null> {
  const ideas = await readFolder(join(checkout, IDEAS_FOLDER), (file, { content, mtimeMs }): Idea => ({
    ...parseIdea(file, content),
    modifiedAt: mtimeMs
  }))
  return ideas && ideas.sort((a, b) => b.modifiedAt - a.modifiedAt || a.file.localeCompare(b.file))
}

/** The ideas in docs/ideas/done/, last finished first. */
export async function readDoneIdeas(checkout: string): Promise<DoneIdea[]> {
  const ideas = await readFolder(join(checkout, IDEAS_FOLDER, DONE_FOLDER), (file, { content, mtimeMs, ctimeMs }): DoneIdea => ({
    ...parseIdea(file, content),
    modifiedAt: mtimeMs,
    // Without a history entry, `ctimeMs` is the best guess: moving a file sets it, but leaves the modified time alone.
    doneAt: lastTimeOf(content, 'done') ?? ctimeMs
  }))
  return (ideas ?? []).sort((a, b) => b.doneAt - a.doneAt || a.file.localeCompare(b.file))
}

/** At most `max` characters, cut between words when there is a gap to cut at. */
function firstWords(text: string, max: number, gap: string): string {
  if (text.length <= max) return text
  const end = text.lastIndexOf(gap, max)
  return text.slice(0, end > 0 ? end : max)
}

export type NewIdeaOptions = {
  /** Goes at the end of the heading, unless the text brought its own. */
  emoji?: string
  /** Markdown to keep as is, in place of repeating the text under the heading. */
  details?: string
  via?: string
  at?: Date
  /** Hears what went wrong with the history or the commit, neither of which stops the idea. */
  log?: Log
}

/** The same shape Sort Of writes: heading, full text, `_Captured ..._` footer. */
export function formatIdea(text: string, { emoji = '', details, via = 'Lo-Edea', at = new Date() }: NewIdeaOptions = {}): string {
  const title = firstWords(text, MAX_NEW_TITLE, ' ')
  const date = at.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
  // Node puts a narrow no-break space before AM/PM.
  const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ')
  const shortened = title !== text
  const more = details?.trim()
  // A shortened heading loses words, so the full text stays even when there are details.
  const body = more ? (shortened ? `${text}\n\n${more}` : more) : text
  const suffix = emoji && !splitEmoji(title).emoji ? ` ${emoji}` : ''
  return `# ${title}${shortened ? '…' : ''}${suffix}\n\n${body}\n\n_Captured ${date} at ${time} via ${via}._\n`
}

/** The names in use. Only files directly in docs/ideas/ count, not those in archive/ or done/. */
async function activeNames(folder: string): Promise<Set<string>> {
  try {
    const names = (await readdir(folder)).filter((name) => /\.md$/i.test(name))
    return new Set(names.map((name) => slugKey(name.slice(0, -3))))
  } catch (error) {
    if (isMissing(error)) return new Set()
    throw error
  }
}

export type FileNaming = Naming & {
  /** Hears each file name right before a file is created under it, which still fails if the name was just taken. */
  onPick?: (file: string) => void
}

/** Names get used again, and a new idea must not look built because an old one was. Not worth failing over. */
const forgetState = (checkout: string, file: string): Promise<void> =>
  setState(checkout, file, 'normal').catch(() => {})

/** For what has no other place to say that an entry was not written; stdout is the MCP server's. */
const logToStderr: Log = (line) => console.error(line)

/** Picks a name and emojis, and creates the file under that name; `create` must fail with EEXIST on a taken one. */
async function withNewName(
  folder: string,
  idea: IdeaText,
  naming: FileNaming,
  create: (file: string, emoji: string) => Promise<void>
): Promise<string> {
  const taken = await activeNames(folder)
  let { slug, emoji } = await pickName(idea, taken, naming)
  for (;;) {
    const file = `${slug}.md`
    naming.onPick?.(file)
    try {
      await create(file, emoji)
      return file
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    // Taken while the model was thinking. Asking again could take as long, so plain code picks other words.
    taken.add(slug)
    for (const name of await activeNames(folder)) taken.add(name)
    slug = plainSlug(idea, taken)
  }
}

/** With the history it starts out with. */
function newIdea(text: string, { via = 'Lo-Edea', at = new Date(), emoji = '', log = logToStderr, ...rest }: NewIdeaOptions): string {
  const bare = formatIdea(text, { ...rest, via, at })
  const content = formatIdea(text, { ...rest, via, at, emoji })
  const captured = tryEntry(content, { event: 'captured', at, via }, log)
  // The same when the text brought its own.
  return content === bare ? captured : tryEntry(captured, { event: 'emojis', at, emojis: emoji }, log)
}

/** Commits a change to active ideas, or to files in the folders inside docs/ideas/. */
const commitFiles = (checkout: string, files: string[], message: string, log: Log): Promise<void> =>
  commitIdea(checkout, files.map((file) => `${IDEAS_FOLDER}/${file}`), message, log)

/** Writes and commits a new idea and returns its file name; never overwrites an existing one. */
export async function addIdea(
  checkout: string,
  input: string,
  naming: FileNaming,
  options?: NewIdeaOptions
): Promise<string> {
  const text = input.replace(/\s+/g, ' ').trim()
  if (!text) throw Object.assign(new Error('the idea is empty'), { code: 'invalid_params' })
  const folder = join(checkout, IDEAS_FOLDER)
  const added = await withNewName(folder, { text, more: options?.details }, naming, async (file, emoji) => {
    // Both only now, as folders can go away while a model is thinking. A deleted checkout must not come back.
    await stat(checkout)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, file), newIdea(text, { ...options, emoji }), { flag: 'wx' })
    await forgetState(checkout, file)
  })
  await commitFiles(checkout, [added], `Add idea: ${slugOf(added)}`, options?.log ?? logToStderr)
  return added
}

/**
 * The second half of a move that started with a link: takes the old name away. If someone else did that first,
 * they have the idea now, so this undoes the link and fails with ENOENT.
 */
async function dropOldName(source: string, linked: string): Promise<void> {
  // Not a plain unlink: on macOS two of those at once both succeed, and the idea would end up with two names.
  const claimed = join(dirname(source), `.${randomUUID()}`)
  try {
    await rename(source, claimed)
  } catch (error) {
    if (isMissing(error)) await unlink(linked)
    throw error
  }
  await unlink(claimed)
}

/** What to name an existing idea after: its title, or the full text below when the title was cut off. */
function textToName(file: string, content: string): IdeaText {
  const { title, body } = readBlocks(file, content)
  const start = /^(.+?)\s*(?:…|\.{3})$/.exec(title)?.[1]
  const text = start === undefined ? title : (body.find((block) => block.startsWith(start)) ?? start)
  return { text, more: body.join(' ') }
}

/** Puts the emojis at the end of the heading, making one from the file name if needed. The rest stays as it is. */
function withEmoji(file: string, content: string, emoji: string): string {
  if (readBlocks(file, content).emoji) return content
  const heading = findHeading(content)
  if (heading) return `${content.slice(0, heading.end)} ${emoji}${content.slice(heading.end)}`
  const start = startOf(content)
  const newline = content.includes('\r\n') ? '\r\n' : '\n'
  const made = `# ${titleFromFile(file)} ${emoji}${newline}${newline}`
  return `${content.slice(0, start)}${made}${content.slice(start)}`
}

/** `file` is what to name an idea without a heading after. */
const writeEmoji = (path: string, file: string, emoji: string, log: Log): Promise<void> =>
  editInPlace(path, (content) => {
    const after = withEmoji(file, content, emoji)
    return after === content ? content : tryEntry(after, { event: 'emojis', emojis: emoji }, log)
  })

export type EmojiResult =
  | { status: 'added' }
  /** It has emojis already. */
  | { status: 'kept' }
  /** No model gave any. */
  | { status: 'unanswered' }
  /** Someone moved, renamed or deleted it first. */
  | { status: 'gone' }

/** Gives one active idea emojis if it has none, and commits that. */
export async function addEmoji(checkout: string, file: string, naming: Naming): Promise<EmojiResult> {
  requireIdeaFile(file)
  const path = join(checkout, IDEAS_FOLDER, file)
  try {
    const { content } = await readSteady(path)
    if (readBlocks(file, content).emoji) return { status: 'kept' }
    const emoji = await pickEmoji(textToName(file, content), naming)
    if (!emoji) return { status: 'unanswered' }
    const log = naming.log ?? logToStderr
    await writeEmoji(path, file, emoji, log)
    await commitFiles(checkout, [file], `Add emojis to idea: ${slugOf(file)}`, log)
    return { status: 'added' }
  } catch (error) {
    if (isMissing(error)) return { status: 'gone' }
    throw error
  }
}

export type RenameResult =
  | { status: 'renamed'; file: string }
  /** Its name is short enough already. */
  | { status: 'kept' }
  /** Someone moved, renamed or deleted it first. */
  | { status: 'gone' }

/**
 * Gives one active idea a short name if its own is over 5 words, and emojis if it has none. Apart from its history,
 * the rest of its content and its modified time stay as they are. Commits that.
 * Once `naming.stop` is aborted it fails and leaves the file alone: a rename can wait for a proper name.
 */
export async function renameLongIdea(checkout: string, file: string, naming: FileNaming): Promise<RenameResult> {
  requireIdeaFile(file)
  if (!isLongName(file)) return { status: 'kept' }
  const folder = join(checkout, IDEAS_FOLDER)
  const source = join(folder, file)
  const log = naming.log ?? logToStderr
  try {
    const idea = textToName(file, (await readSteady(source)).content)
    // Linked first, because a rename would silently replace an idea of the same name.
    let picked = ''
    const renamed = await withNewName(folder, idea, naming, (name, emoji) => {
      naming.stop?.throwIfAborted()
      picked = emoji
      return link(source, join(folder, name))
    })
    // While the old name is there too, so that nobody sees the new one without emojis and has them picked again.
    if (picked) await writeEmoji(join(folder, renamed), file, picked, log)
    await forgetState(checkout, renamed)
    await dropOldName(source, join(folder, renamed))
    await logEvent(join(folder, renamed), { event: 'renamed', from: file }, log)
    await commitFiles(checkout, [file, renamed], `Rename idea: ${slugOf(file)} to ${slugOf(renamed)}`, log)
    return { status: 'renamed', file: renamed }
  } catch (error) {
    if (isMissing(error)) return { status: 'gone' }
    throw error
  }
}

/** Tries `name.md`, then `name-2.md` and so on; `create` must fail with EEXIST on a taken name. */
async function withFreeName(name: string, create: (file: string) => Promise<void>): Promise<string> {
  for (let copy = 1; ; copy++) {
    const file = copy === 1 ? `${name}.md` : `${name}-${copy}.md`
    try {
      await create(file)
      return file
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

/** Refuses anything but the name of a Markdown file directly in docs/ideas/. */
export function requireIdeaFile(file: string): void {
  if (basename(file) !== file || !/\.md$/i.test(file)) {
    throw Object.assign(new Error(`not an idea file: ${file}`), { code: 'invalid_params' })
  }
}

/** Moves an idea into a folder inside docs/ideas/ and returns its file name there; never overwrites one. */
async function shelve(checkout: string, file: string, shelf: string, event: HistoryEntry['event'], log: Log): Promise<string> {
  requireIdeaFile(file)
  const source = join(checkout, IDEAS_FOLDER, file)
  await stat(source)
  const folder = join(checkout, IDEAS_FOLDER, shelf)
  await mkdir(folder, { recursive: true })
  // Linked first, because a rename would silently replace an idea of the same name.
  const shelved = await withFreeName(file.replace(/\.md$/i, ''), (name) => link(source, join(folder, name)))
  await dropOldName(source, join(folder, shelved))
  await forgetState(checkout, file)
  // Last, when it is sure that nobody else moved it.
  await logEvent(join(folder, shelved), { event }, log)
  return shelved
}

/** Commits it too. */
export async function archiveIdea(checkout: string, file: string, log = logToStderr): Promise<string> {
  const archived = await shelve(checkout, file, ARCHIVE_FOLDER, 'archived', log)
  await commitFiles(checkout, [file, `${ARCHIVE_FOLDER}/${archived}`], `Archive idea: ${slugOf(file)}`, log)
  return archived
}

/** For an idea that has been built and checked. Unlike the other changes, this is not committed. */
export const finishIdea = (checkout: string, file: string, log = logToStderr): Promise<string> =>
  shelve(checkout, file, DONE_FOLDER, 'done', log)

/** Adds an entry to an active idea's history. */
export const logIdea = (checkout: string, file: string, entry: HistoryEntry, log: Log): Promise<void> =>
  logEvent(join(checkout, IDEAS_FOLDER, file), entry, log)

/** For ideas whose agent ended while it was working on them. */
export async function logStopped(checkout: string, files: string[], log: Log): Promise<void> {
  for (const file of files) await logIdea(checkout, file, { event: 'stopped' }, log)
}

/** `trash` ships with macOS 15 and later. */
async function moveToTrash(path: string): Promise<void> {
  await promisify(execFile)('/usr/bin/trash', ['-s', path])
}

/** Moves an idea to the Trash and commits that. Tests pass their own `trash`, to keep out of the real one. */
export async function trashIdea(checkout: string, file: string, log = logToStderr, trash = moveToTrash): Promise<void> {
  const path = join(checkout, IDEAS_FOLDER, file)
  await stat(path)
  await trash(path)
  await forgetState(checkout, file)
  await commitFiles(checkout, [file], `Delete idea: ${slugOf(file)}`, log)
}
