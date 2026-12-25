// Real folders in a temporary directory, with a stand-in for the models that answers when the test says so.
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { createIdeaJobs, type IdeaJobs } from './idea-jobs'
import type { IdeaState } from './protocol'
import { readHistory } from './test-history'

const LONG = 'one-two-three-four-five-six.md'

const isConflict = (error: unknown): boolean => (error as { code?: string }).code === 'conflict'

let checkout = ''
let jobs: IdeaJobs
/** One entry per question a model was asked and has not answered. */
let questions: { prompt: string; answer: (slug: string) => void }[] = []
let asked = 0
let logs: string[] = []
let changes: string[] = []
let states = new Map<string, IdeaState>()

const folder = (...rest: string[]): string => join(checkout, 'docs/ideas', ...rest)
const write = (file: string, content = `# About ${file} 🚢📡`): Promise<void> => writeFile(folder(file), content)

function start(): void {
  questions = []
  asked = 0
  logs = []
  changes = []
  states = new Map()
  jobs = createIdeaJobs({
    models: [
      {
        name: 'stand-in',
        timeLimitMs: 60_000,
        ask: (prompt) =>
          new Promise((resolve) => {
            asked++
            questions.push({ prompt, answer: resolve })
          })
      }
    ],
    log: (line) => void logs.push(line),
    onChange: (workspaceId) => void changes.push(workspaceId),
    readStates: async () => states
  })
}

async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  for (const deadline = Date.now() + 5_000; Date.now() < deadline; await new Promise((done) => setTimeout(done, 2))) {
    if (await check()) return
  }
  throw new Error('it never happened')
}
const answer = async (slug: string, emoji = '🌊🎯'): Promise<void> => {
  await until(() => questions.length > 0)
  questions.shift()!.answer(`${slug} ${emoji}`)
}
const list = async () => (await jobs.list('w1', checkout))!
const shown = async () => (await list()).ideas.map(({ file, naming }) => `${file} ${naming}`).sort()
const files = async () => (await readdir(folder())).sort()

beforeEach(async () => {
  checkout = await realpath(await mkdtemp(join(tmpdir(), 'lo-edea-')))
  await mkdir(folder(), { recursive: true })
  start()
})
afterEach(async () => {
  await jobs.stop()
  await rm(checkout, { recursive: true, force: true })
})

test('lists at once, renames a long name in the background, and says when that is over', async () => {
  await write(LONG, '# Sonar 🚢📡\n\nPing.')
  await write('radar.md')
  for (let times = 0; times < 3; times++) assert.deepEqual(await shown(), [`${LONG} running`, 'radar.md idle'])
  assert.deepEqual(changes, [])

  await answer('ping-ships')
  await until(() => changes.length > 0)
  assert.deepEqual(await shown(), ['ping-ships.md idle', 'radar.md idle'])
  assert.equal((await readHistory(folder('ping-ships.md'))).rest, '# Sonar 🚢📡\n\nPing.')
  assert.deepEqual([asked, changes, logs], [1, ['w1'], []])
})

test('names picked at the same time do not clash, and a folder full of long names waits its turn', async () => {
  const long = Array.from({ length: 7 }, (_, index) => `an-idea-about-the-number-${'abcdefg'[index]}.md`)
  await Promise.all(long.map((file) => write(file, `# ${file} 🚢📡`)))
  assert.deepEqual(await shown(), long.map((file) => `${file} running`))
  await until(() => questions.length === 3)
  for (const _ of long) await answer('ping-ships')
  await until(async () => (await shown()).every((idea) => idea.endsWith(' idle')))
  const contents = await Promise.all((await files()).map(async (file) => (await readHistory(folder(file))).rest))
  assert.deepEqual(contents.sort(), long.map((file) => `# ${file} 🚢📡`))
})

test('a rename that fails outright is logged once and not tried again', async () => {
  await write(LONG)
  await chmod(folder(), 0o555)
  try {
    await list()
    await answer('ping')
    await until(() => changes.length > 0)
    assert.deepEqual(await shown(), [`${LONG} idle`])
    assert.deepEqual(await shown(), [`${LONG} idle`])
  } finally {
    await chmod(folder(), 0o755)
  }
  assert.equal(asked, 1)
  assert.equal(logs.length, 1)
  assert.match(logs[0]!, /cannot rename one-two/)
  assert.equal(await jobs.use(checkout, LONG, async () => 'used'), 'used')
})

test('an idea cannot be used while it is renamed, nor renamed while it is used', async () => {
  await write(LONG)
  await jobs.use(checkout, LONG, async () => assert.deepEqual(await shown(), [`${LONG} idle`]))
  assert.deepEqual(await shown(), [`${LONG} running`])
  for (const file of [LONG, LONG.toUpperCase()]) {
    await assert.rejects(jobs.use(checkout, file, async () => assert.fail('it was used')), isConflict)
  }
  assert.equal(await jobs.use(checkout, 'radar.md', async () => 'other ideas are fine'), 'other ideas are fine')
})

test('says which listed idea came from which request', async () => {
  const adding = jobs.add(checkout, 'Have sonar', 'request-1')
  await until(() => questions.length > 0)
  assert.deepEqual(await list(), { ideas: [], added: [] })
  await answer('ping-ships')
  // Seen as soon as the file is, whether or not the request was answered.
  await until(async () => (await list()).ideas.length > 0)
  assert.deepEqual((await list()).added, [{ id: 'request-1', file: 'ping-ships.md' }])
  assert.equal(await adding, 'ping-ships.md')
  await rm(folder('ping-ships.md'))
  assert.deepEqual((await list()).added, [])
})

test('when stopped, saves the new idea under a plain name and leaves the old ones alone', async () => {
  await write(LONG)
  await list()
  const adding = jobs.add(checkout, 'Have sonar', 'request-1')
  await until(() => questions.length === 2)
  await jobs.stop()
  assert.equal(await adding, 'sonar.md')
  assert.deepEqual(await files(), [LONG, 'sonar.md'])
  assert.deepEqual(await shown(), [`${LONG} idle`, 'sonar.md idle'])
  assert.deepEqual([asked, changes], [2, []])

  // No model got to pick its emojis, so the next worker has that to do as well.
  start()
  assert.deepEqual(await shown(), [`${LONG} running`, 'sonar.md running'])
})

test('an idea or a checkout that goes away while it is renamed is no error', async () => {
  await write(LONG)
  await list()
  await until(() => questions.length > 0)
  await rm(checkout, { recursive: true })
  await answer('ping')
  await until(() => changes.length > 0)
  assert.deepEqual(logs, [])
  assert.equal(await jobs.list('w1', checkout), null)
})

test('leaves an idea alone while its agent still uses it', async () => {
  await write(LONG)
  states.set(LONG, 'building')
  assert.deepEqual((await list()).ideas.map(({ state, naming }) => [state, naming]), [['building', 'idle']])
  states.set(LONG, 'ready')
  assert.deepEqual(await shown(), [`${LONG} idle`])
  assert.equal(asked, 0)

  states.clear()
  assert.deepEqual(await shown(), [`${LONG} running`])
  await answer('ping')
  await until(async () => (await files()).join() === 'ping.md')
})

test('gives an idea without emojis some in the background, once, and one with a long name both in one question', async () => {
  await write('sonar.md', '# Sonar')
  assert.deepEqual(await shown(), ['sonar.md running'])
  await assert.rejects(jobs.use(checkout, 'sonar.md', async () => assert.fail('it was used')), isConflict)
  await answer('')
  await until(() => changes.length > 0)
  assert.deepEqual((await list()).ideas.map(({ title, emoji, naming }) => [title, emoji, naming]), [['Sonar', '🌊🎯', 'idle']])
  assert.equal(asked, 1)

  await write(LONG, '# Radar')
  await list()
  await answer('radar')
  await until(() => changes.length > 1)
  assert.deepEqual(await shown(), ['radar.md idle', 'sonar.md idle'])
  assert.equal((await readHistory(folder('radar.md'))).rest, '# Radar 🌊🎯')
  assert.deepEqual([asked, logs], [2, []])
})

test('an idea that no model has emojis for stays as it is and is not asked about again', async () => {
  await write('sonar.md', '# Sonar')
  await list()
  await answer('sorry', '')
  await until(() => changes.length > 0)
  for (let times = 0; times < 2; times++) assert.deepEqual(await shown(), ['sonar.md idle'])
  assert.equal(await readFile(folder('sonar.md'), 'utf8'), '# Sonar')
  assert.equal(asked, 1)
  assert.deepEqual(logs, ['stand-in did not pick emojis: the answer is not 2-3 emojis'])
})

test('gives no emojis to an idea that is being built or ready to check', async () => {
  await write('sonar.md', '# Sonar')
  for (const state of ['building', 'ready'] as const) {
    states.set('sonar.md', state)
    assert.deepEqual(await shown(), ['sonar.md idle'])
  }
  assert.equal(asked, 0)
})
