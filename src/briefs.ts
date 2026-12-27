// Instructions for an agent that are too long for its prompt. Orca pastes a prompt into Claude Code, which takes a long
// paste for text from elsewhere and runs no command in it. So the prompt is short and names a file with the rest.
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Names another folder to keep them in. The tests use it to stay away from the real one. */
export const BRIEFS_VARIABLE = 'LO_EDEA_BRIEFS'

/** Gives the full path. Named after what it says, so a later send never changes a file that an agent has yet to read. */
export async function writeBrief(text: string): Promise<string> {
  const folder = process.env[BRIEFS_VARIABLE] || join(homedir(), 'Library/Caches/lo-edea/briefs')
  const path = join(folder, `${createHash('sha256').update(text).digest('hex').slice(0, 16)}.md`)
  await mkdir(folder, { recursive: true })
  // Renamed into place, so nobody reads half a file.
  const draft = `${path}.${randomUUID()}`
  await writeFile(draft, `${text}\n`)
  await rename(draft, path)
  return path
}
