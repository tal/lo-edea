// Runs src/mcp.ts as agents do: a separate process, started inside the project.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { readStates, startBuilding } from './states.ts'
import { eventsOf, readHistory } from './test-history.ts'

const SERVER = fileURLToPath(new URL('./mcp.ts', import.meta.url))
let checkout = ''
let programs = ''
let states = ''

beforeEach(async () => {
  checkout = await realpath(await mkdtemp(join(tmpdir(), 'lo-edea-')))
  await mkdir(join(checkout, '.git'))
  await mkdir(join(checkout, 'src/deep'), { recursive: true })
  programs = ''
  states = await realpath(await mkdtemp(join(tmpdir(), 'lo-edea-states-')))
  // For the worker's side, which these tests read the states with.
  process.env.LO_EDEA_STATES = states
})
afterEach(async () => {
  for (const folder of [checkout, states]) await rm(folder, { recursive: true, force: true })
})

const start = () =>
  spawn('node', [SERVER], {
    cwd: join(checkout, 'src/deep'),
    // No model programs to be found, so ideas get their names from the plain-code rule.
    env: { ...process.env, LO_EDEA_PROGRAMS: programs, LO_EDEA_STATES: states, ORCA_TERMINAL_HANDLE: 't1' },
    stdio: ['pipe', 'pipe', 'inherit']
  })

const lines = (messages: object[]): string =>
  messages.map((message) => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`).join('')

async function talk(...messages: object[]): Promise<any[]> {
  const server = start()
  let output = ''
  server.stdout.on('data', (chunk) => (output += chunk))
  server.stdin.end(lines(messages))
  const [code] = await once(server, 'close')
  assert.equal(code, 0)
  return output.trim().split('\n').map((line) => JSON.parse(line))
}

async function until<T>(check: () => Promise<T | undefined>): Promise<T> {
  for (const deadline = Date.now() + 5_000; Date.now() < deadline; await new Promise((done) => setTimeout(done, 5))) {
    const value = await check()
    if (value !== undefined) return value
  }
  throw new Error('it never happened')
}

const add = (id: number, input: object) => ({
  id,
  method: 'tools/call',
  params: { name: 'add_idea', arguments: input }
})

test('an agent finds the tool and adds an idea to the root of its project', async () => {
  const [hello, list, added] = await talk(
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    add(3, { idea: 'Have sonar', details: 'It should:\n\n- ping\n- pong' })
  )
  assert.equal(hello.result.protocolVersion, '2025-06-18')
  assert.deepEqual(list.result.tools.map((tool: { name: string }) => tool.name), ['add_idea', 'mark_idea', 'finish_idea'])
  assert.deepEqual(added.result, {
    content: [{ type: 'text', text: 'Saved docs/ideas/sonar.md' }],
    isError: false
  })
  const { history, rest } = await readHistory(join(checkout, 'docs/ideas/sonar.md'))
  assert.deepEqual(eventsOf(history), [{ event: 'captured', via: 'Lo-Edea (agent)' }])
  assert.match(
    rest,
    /^# Have sonar\n\nIt should:\n\n- ping\n- pong\n\n_Captured .+ via Lo-Edea \(agent\)\._\n$/
  )
})

test('an idea from an agent gets its name from a model too', async () => {
  programs = join(checkout, 'programs')
  await mkdir(programs)
  await writeFile(join(programs, 'claude'), '#!/bin/sh\necho ping-ships 🚢📡\n')
  await chmod(join(programs, 'claude'), 0o755)
  const [added] = await talk(add(1, { idea: 'Have sonar' }))
  assert.equal(added.result.content[0].text, 'Saved docs/ideas/ping-ships.md')
  assert.match((await readHistory(join(checkout, 'docs/ideas/ping-ships.md'))).rest, /^# Have sonar 🚢📡\n/)
})

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  test(`${signal} while a model is thinking still saves the idea, and stops the model`, async () => {
    programs = join(checkout, 'programs')
    await mkdir(programs)
    const pidFile = join(checkout, 'pid')
    await writeFile(
      join(programs, 'claude'),
      `#!/bin/sh\necho $$ > "${pidFile}.new"\nmv "${pidFile}.new" "${pidFile}"\nexec sleep 30\n`
    )
    await chmod(join(programs, 'claude'), 0o755)
    const server = start()
    const closed = once(server, 'close')
    try {
      // Its input stays open, so only the signal can end it.
      server.stdin.write(lines([add(1, { idea: 'Have sonar' })]))
      const pid = Number(await until(() => readFile(pidFile, 'utf8').catch(() => undefined)))
      server.kill(signal)
      assert.deepEqual(await closed, [0, null])
      assert.deepEqual(await readdir(join(checkout, 'docs/ideas')), ['sonar.md'])
      await until(async () => {
        try {
          process.kill(pid, 0)
          return undefined
        } catch {
          return 'gone'
        }
      })
    } finally {
      server.kill('SIGKILL')
    }
  })
}

test('tells the agent what was wrong instead of writing a file', async () => {
  const answers = await talk(add(1, { idea: '  ' }), add(2, {}), { id: 3, method: 'nope' })
  assert.equal(answers[0].result.isError, true)
  assert.equal(answers[1].result.isError, true)
  assert.equal(answers[2].error.code, -32601)
  assert.ok(!(await readdir(checkout)).includes('docs'))
})

test('an agent moves a finished idea to done/, and nothing outside docs/ideas/', async () => {
  const ideas = join(checkout, 'docs/ideas')
  await mkdir(join(ideas, 'done'), { recursive: true })
  await writeFile(join(ideas, 'done/sonar.md'), 'an older one')
  await writeFile(join(ideas, 'sonar.md'), 'sonar')
  await writeFile(join(checkout, 'README.md'), 'keep me')
  const finish = (id: number, file: string) => ({
    id,
    method: 'tools/call',
    params: { name: 'finish_idea', arguments: { file } }
  })
  const answers = await talk(finish(1, 'docs/ideas/sonar.md'), finish(2, 'sonar.md'), finish(3, '../../README.md'))
  assert.deepEqual(answers[0].result, {
    content: [{ type: 'text', text: 'Moved to docs/ideas/done/sonar-2.md' }],
    isError: false
  })
  assert.equal(answers[1].result.isError, true)
  assert.equal(answers[2].result.isError, true)
  assert.deepEqual(await readdir(ideas), ['done'])
  assert.equal(await readFile(join(ideas, 'done/sonar.md'), 'utf8'), 'an older one')
  assert.equal(await readFile(join(checkout, 'README.md'), 'utf8'), 'keep me')
})

const mark = (id: number, file: string, state: string, note: unknown = `now ${state}`) => ({
  id,
  method: 'tools/call',
  params: { name: 'mark_idea', arguments: { file, state, note } }
})
const historyOf = async (file: string) => eventsOf((await readHistory(join(checkout, 'docs/ideas', file))).history)
const shownStates = async () => Object.fromEntries(await readStates(checkout, 0))

/** An agent that keeps running, and waits for each answer. */
function agent() {
  const server = start()
  let output = ''
  server.stdout.on('data', (chunk) => (output += chunk))
  let answered = 0
  return {
    server,
    async call(message: object): Promise<any> {
      server.stdin.write(lines([message]))
      const line = await until(async () => (output.split('\n').length - 1 > answered ? output.split('\n')[answered] : undefined))
      answered++
      return JSON.parse(line).result
    }
  }
}

async function writeIdeas(...files: string[]): Promise<void> {
  await mkdir(join(checkout, 'docs/ideas'), { recursive: true })
  for (const file of files) await writeFile(join(checkout, 'docs/ideas', file), `# ${file}\n`)
}

test('an agent takes an idea from normal to building, ready, building for a fix, normal, ready and done', async () => {
  await writeIdeas('sonar.md')
  const { server, call } = agent()
  try {
    assert.deepEqual(await shownStates(), {})
    const steps = [['building', { 'sonar.md': 'building' }], ['ready', { 'sonar.md': 'ready' }], ['building', { 'sonar.md': 'building' }], ['normal', {}], ['ready', { 'sonar.md': 'ready' }]] as const
    for (const [state, shown] of steps) {
      assert.deepEqual(await call(mark(1, 'docs/ideas/sonar.md', state)), {
        content: [{ type: 'text', text: `Marked docs/ideas/sonar.md as ${state}` }],
        isError: false
      })
      assert.deepEqual(await shownStates(), shown)
      assert.equal((await readHistory(join(checkout, 'docs/ideas/sonar.md'))).rest, '# sonar.md\n')
    }
    await call({ id: 1, method: 'tools/call', params: { name: 'finish_idea', arguments: { file: 'sonar.md' } } })
    assert.deepEqual(await shownStates(), {})
    const marked = steps.map(([state]) => ({ event: state, note: `now ${state}` }))
    assert.deepEqual(await historyOf('done/sonar.md'), [...marked, { event: 'done' }])
  } finally {
    server.kill('SIGKILL')
  }
})

for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
  test(`when an agent ends with ${signal}, what it was building is normal again, and what is ready stays ready`, async () => {
    await writeIdeas('sonar.md', 'radar.md')
    const { server, call } = agent()
    const closed = once(server, 'close')
    try {
      await call(mark(1, 'sonar.md', 'building'))
      await call(mark(2, 'radar.md', 'ready'))
      assert.deepEqual(await shownStates(), { 'sonar.md': 'building', 'radar.md': 'ready' })
    } finally {
      server.kill(signal)
    }
    await closed
    assert.deepEqual(await shownStates(), { 'radar.md': 'ready' })
    // One that was killed outright cannot say so itself.
    const stopped = signal === 'SIGTERM' ? [{ event: 'stopped' }] : []
    assert.deepEqual(await historyOf('sonar.md'), [{ event: 'building', note: 'now building' }, ...stopped])
    assert.deepEqual(await historyOf('radar.md'), [{ event: 'ready', note: 'now ready' }])
  })
}

test('what the worker marked for an agent it started stays building until that agent marks it or ends', async () => {
  await writeIdeas('sonar.md', 'radar.md', 'other.md')
  const markOf = async (file: string) => {
    const [folder] = await readdir(states)
    const names = await readdir(join(states, folder!))
    const marks = await Promise.all(names.map(async (name) => JSON.parse(await readFile(join(states, folder!, name), 'utf8'))))
    return marks.find((one) => one.file === file)
  }
  const { server, call } = agent()
  const closed = once(server, 'close')
  try {
    // The agent can be up before the worker has written this down.
    await call({ id: 1, method: 'ping' })
    await startBuilding(checkout, 'sonar.md', 't1')
    await startBuilding(checkout, 'radar.md', 't1')
    await startBuilding(checkout, 'other.md', 't2')
    await call({ id: 2, method: 'ping' })
    assert.deepEqual(await markOf('sonar.md'), { file: 'sonar.md', state: 'building', pid: server.pid, terminalId: 't1' })
    assert.deepEqual(await markOf('other.md'), { file: 'other.md', state: 'building', terminalId: 't2' })

    await call(mark(3, 'sonar.md', 'normal'))
    assert.deepEqual(await shownStates(), { 'radar.md': 'building', 'other.md': 'building' })
  } finally {
    server.kill('SIGTERM')
  }
  await closed
  assert.deepEqual(await shownStates(), { 'other.md': 'building' })
})

test('refuses a mark without a short note, and says when the history cannot take one', async () => {
  await writeIdeas('sonar.md')
  const path = join(checkout, 'docs/ideas/sonar.md')
  const answers = await talk(mark(1, 'sonar.md', 'ready', null), mark(2, 'sonar.md', 'ready', ' '), mark(3, 'sonar.md', 'ready', 'x'.repeat(301)))
  assert.deepEqual(answers.map(({ result }) => result.isError), [true, true, true])
  assert.deepEqual(await shownStates(), {})
  assert.equal(await readFile(path, 'utf8'), '# sonar.md\n')

  await writeFile(path, '---\nhistory: mine\n---\n# sonar.md\n')
  const [{ result }] = await talk(mark(1, 'sonar.md', 'ready'))
  assert.equal(result.isError, false)
  assert.match(result.content[0].text, /^Marked docs\/ideas\/sonar\.md as ready\nready is not in the history: its `history:` is not a list/)
  assert.deepEqual(await shownStates(), { 'sonar.md': 'ready' })
})

test('refuses to mark an idea that is not there, a file elsewhere, or a state that does not exist', async () => {
  await writeIdeas('sonar.md')
  await writeFile(join(checkout, 'README.md'), 'keep me')
  const answers = await talk(mark(1, 'gone.md', 'ready'), mark(2, '../../README.md', 'ready'), mark(3, 'sonar.md', 'nearly'))
  assert.deepEqual(answers.map(({ result }) => result.isError), [true, true, true])
  assert.deepEqual(await shownStates(), {})
})
