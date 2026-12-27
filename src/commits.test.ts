// Runs against a real Git repository in a temporary folder.
import { execFile } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { addEmoji, addIdea, archiveIdea, finishIdea, renameLongIdea, trashIdea } from './ideas'

let project = ''
let problems: string[] = []
const log = (line: string): void => void problems.push(line)
const naming = (answer = '') => ({ models: [{ name: 'fake', timeLimitMs: 1_000, ask: async () => answer }] })

/** Away from the user's own Git settings, for the code under test as well. */
const SETTINGS = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com'
}

const git = async (...args: string[]): Promise<string> =>
  (await promisify(execFile)('git', ['-C', project, ...args])).stdout.trim()
const idea = (...path: string[]): string => join(project, 'docs/ideas', ...path)
const subjects = async (): Promise<string[]> => (await git('log', '--format=%s')).split('\n')
/** Such as `A docs/ideas/sonar.md`. */
const lastCommit = async (): Promise<string[]> =>
  (await git('show', '--format=', '--name-status', '--no-renames')).split('\n').map((line) => line.replace('\t', ' '))
const status = (): Promise<string> => git('status', '--porcelain', '--untracked-files=all', '--no-renames')

beforeEach(async () => {
  Object.assign(process.env, SETTINGS)
  problems = []
  project = await realpath(await mkdtemp(join(tmpdir(), 'lo-edea-commits-')))
  process.env.LO_EDEA_STATES = join(project, '.git/states')
  process.env.LO_EDEA_PROGRAMS = ''
  await git('init', '-q', '-b', 'main')
  await mkdir(idea(), { recursive: true })
  await writeFile(idea('radar.md'), '# Radar 📡🛩️\n')
  await writeFile(join(project, 'code.ts'), 'one\n')
  await git('add', '.')
  await git('commit', '-q', '-m', 'start')
})
afterEach(() => rm(project, { recursive: true, force: true }))

test('adding, archiving and deleting each make a commit of their own', async () => {
  await addIdea(project, 'Have sonar', naming(), { log })
  assert.deepEqual(await lastCommit(), ['A docs/ideas/sonar.md'])
  await archiveIdea(project, 'sonar.md', log)
  assert.deepEqual(await lastCommit(), ['D docs/ideas/sonar.md', 'A docs/ideas/archive/sonar.md'].sort((a, b) => a.slice(2).localeCompare(b.slice(2))))
  await trashIdea(project, 'radar.md', log, (path) => rm(path))
  assert.deepEqual(await lastCommit(), ['D docs/ideas/radar.md'])
  assert.deepEqual(await subjects(), ['Delete idea: radar', 'Archive idea: sonar', 'Add idea: sonar', 'start'])
  assert.equal(await status(), '')
  assert.deepEqual(problems, [])
})

test('so do a new name and new emojis, but not finishing', async () => {
  const long = 'have-some-radar-and-sonar-too.md'
  await writeFile(idea(long), '# Have some radar and sonar too\n')
  await renameLongIdea(project, long, { ...naming('ping-ships 🚢📡'), log })
  // The old name was never in Git.
  assert.deepEqual(await lastCommit(), ['A docs/ideas/ping-ships.md'])
  await writeFile(idea('mast.md'), '# Mast\n')
  await addEmoji(project, 'mast.md', { ...naming('🚢📡'), log })
  assert.deepEqual((await subjects()).slice(0, 2), ['Add emojis to idea: mast', 'Rename idea: have-some-radar-and-sonar-too to ping-ships'])
  assert.equal(await status(), '')

  await finishIdea(project, 'mast.md', log)
  assert.equal((await subjects())[0], 'Add emojis to idea: mast')
  assert.equal(await status(), 'D docs/ideas/mast.md\n?? docs/ideas/done/mast.md')
  assert.deepEqual(problems, [])
})

test('leaves everything else alone, staged or not', async () => {
  await writeFile(join(project, 'staged.ts'), 'new\n')
  await git('add', 'staged.ts')
  await writeFile(join(project, 'code.ts'), 'two\n')
  await writeFile(idea('other.md'), '# Other\n')
  await addIdea(project, 'Have sonar', naming(), { log })
  assert.deepEqual(await lastCommit(), ['A docs/ideas/sonar.md'])
  assert.deepEqual((await status()).split('\n').map((line) => line.trim()), ['M code.ts', 'A  staged.ts', '?? docs/ideas/other.md'])
  assert.deepEqual(problems, [])
})

test('an idea that never was in a commit goes without one', async () => {
  for (const file of ['loose.md', 'staged.md']) await writeFile(idea(file), '# Loose\n')
  await git('add', 'docs/ideas/staged.md')
  for (const file of ['loose.md', 'staged.md']) await trashIdea(project, file, log, (path) => rm(path))
  assert.deepEqual(await subjects(), ['start'])
  assert.equal(await status(), '')
  assert.deepEqual(problems, [])
})

test('says nothing about ideas that Git ignores, or without Git', async () => {
  await writeFile(join(project, '.git/info/exclude'), 'docs/ideas/sonar.md\n')
  await addIdea(project, 'Have sonar', naming(), { log })
  assert.deepEqual(await subjects(), ['start'])
  await rename(join(project, '.git'), join(project, 'not-git'))
  await addIdea(project, 'Have a mast', naming(), { log })
  assert.deepEqual(problems, [])
})

test('works in a folder inside a repository, and before the first commit', async () => {
  await rm(join(project, '.git'), { recursive: true })
  await git('init', '-q', '-b', 'main')
  const part = join(project, 'part [1]')
  await mkdir(part)
  await addIdea(part, 'Have sonar', naming(), { log })
  assert.deepEqual(await lastCommit(), ['A part [1]/docs/ideas/sonar.md'])
  assert.deepEqual(problems, [])
})

test('runs no hooks', async () => {
  for (const hook of ['pre-commit', 'commit-msg', 'prepare-commit-msg', 'post-commit']) {
    await writeFile(join(project, '.git/hooks', hook), `#!/bin/sh\ntouch "${project}/ran"\nexit 1\n`)
    await chmod(join(project, '.git/hooks', hook), 0o755)
  }
  await addIdea(project, 'Have sonar', naming(), { log })
  assert.equal((await subjects())[0], 'Add idea: sonar')
  assert.ok(!(await readdir(project)).includes('ran'))
})

test('ideas added at once each get a commit', async () => {
  const texts = ['Have sonar', 'Have a mast', 'Have an anchor', 'Have a rudder', 'Have a compass']
  await Promise.all(texts.map((text) => addIdea(project, text, naming(), { log })))
  assert.deepEqual(problems, [])
  assert.equal((await subjects()).length, texts.length + 1)
  assert.equal(await status(), '')
})

test('keeps the idea and says why when it cannot commit', async () => {
  await git('checkout', '-q', '--detach')
  await addIdea(project, 'Have sonar', naming(), { log })
  await git('checkout', '-q', 'main')

  await git('checkout', '-q', '-b', 'side')
  await writeFile(join(project, 'code.ts'), 'side\n')
  await git('commit', '-q', '-a', '-m', 'side')
  await git('checkout', '-q', 'main')
  await writeFile(join(project, 'code.ts'), 'main\n')
  await git('commit', '-q', '-a', '-m', 'main')
  await assert.rejects(git('merge', 'side'))
  await addIdea(project, 'Have a mast', naming(), { log })
  await git('merge', '--abort')

  assert.deepEqual(problems, [
    'not committed ("Add idea: sonar"): no branch is checked out',
    'not committed ("Add idea: mast"): Git is in the middle of a merge, a rebase or the like'
  ])
  assert.deepEqual(await subjects(), ['main', 'start'])
  // Nothing was staged on the way.
  assert.equal(await status(), '?? docs/ideas/mast.md\n?? docs/ideas/sonar.md')
  assert.match(await readFile(idea('sonar.md'), 'utf8'), /# Have sonar/)
})
