// Runs src/worker.ts over a mock host, against real folders in a temporary directory.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { afterEach, assert, beforeEach, hostError, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import type { BuildStyle } from './protocol'
import { elapsedMs, readStates, setState } from './states'
import { eventsOf, readHistory, type ReadEntry } from './test-history'
import * as main from './worker'

const isConflict = (error: unknown): boolean => (error as { code?: string }).code === 'conflict'

let checkout = ''
/** Where the worker looks for `claude`, `codex` and `orca`. Empty, so ideas get their names from the plain-code rule. */
let programs = ''
let states = ''
let briefs = ''
/** Claude Code's settings folder, with a `/dynamic-workflow` in it. */
let claudeFolder = ''
const claudeFolderBefore = process.env.CLAUDE_CONFIG_DIR
let worker: TestWorker | undefined

beforeEach(async () => {
  checkout = await realpath(await mkdtemp(join(tmpdir(), 'lo-edea-')))
  programs = await realpath(await mkdtemp(join(tmpdir(), 'lo-edea-programs-')))
  process.env.LO_EDEA_PROGRAMS = programs
  states = await realpath(await mkdtemp(join(tmpdir(), 'lo-edea-states-')))
  process.env.LO_EDEA_STATES = states
  briefs = await realpath(await mkdtemp(join(tmpdir(), 'lo-edea-briefs-')))
  process.env.LO_EDEA_BRIEFS = briefs
  claudeFolder = await realpath(await mkdtemp(join(tmpdir(), 'lo-edea-claude-')))
  process.env.CLAUDE_CONFIG_DIR = claudeFolder
  await mkdir(join(claudeFolder, 'commands'))
  await writeFile(join(claudeFolder, 'commands/dynamic-workflow.md'), '$ARGUMENTS')
})
afterEach(async () => {
  await worker?.deactivate()
  worker = undefined
  if (claudeFolderBefore === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = claudeFolderBefore
  for (const folder of [checkout, programs, states, briefs, claudeFolder]) await rm(folder, { recursive: true, force: true })
})

async function program(name: string, script: string): Promise<void> {
  await writeFile(join(programs, name), `#!/bin/sh\n${script}\n`)
  await chmod(join(programs, name), 0o755)
}

async function start(hostId: string | null = null, path = checkout): Promise<TestWorker> {
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'w1', kind: 'worktree', name: 'main', project: 'demo', path, branch: 'main', hostId }],
        truncated: false
      },
      'editor.open': { opened: true },
      'agent.launch': { terminalId: 't1' },
      'terminal.focus': { focused: true }
    }
  })
  worker = await mountWorker(main, { host })
  return worker
}

/** What the agent is told in full: a dynamic prompt runs a command, and leaves the rest to a file. */
async function instructionsOf(prompt: string): Promise<string> {
  if (!prompt.startsWith('/')) return prompt
  const path = /read all of `([^`]+)`/.exec(prompt)?.[1] ?? ''
  assert.ok(path.startsWith(briefs), prompt)
  return readFile(path, 'utf8')
}

const ideaPath = (file: string): string => join(checkout, 'docs/ideas', file)

/** File events come from the OS, so this waits for one; it fails after 5 s without. */
async function nextPost(running: TestWorker, after: number): Promise<void> {
  const deadline = Date.now() + 5_000
  while (running.posts.length <= after) {
    assert.ok(Date.now() < deadline, 'the watcher never reported the change')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

test('lists markdown files, newest first', async () => {
  await mkdir(ideaPath(''), { recursive: true })
  await writeFile(ideaPath('old.md'), '# Old')
  await writeFile(ideaPath('new.md'), '# New')
  await writeFile(ideaPath('notes.txt'), 'not an idea')
  await utimes(ideaPath('old.md'), 1, 1)
  const running = await start()
  const view = await running.request('ideas.list')
  assert.equal(view.status, 'ready')
  assert.deepEqual(view.status === 'ready' && view.ideas.map(({ title }) => title), ['New', 'Old'])
  assert.deepEqual(running.refusals, [])
})

test('reports a new idea, an edit and a delete', async () => {
  await mkdir(ideaPath(''), { recursive: true })
  const running = await start()
  await running.request('ideas.list')

  for (const change of [
    () => writeFile(ideaPath('one.md'), '# One'),
    () => writeFile(ideaPath('one.md'), '# One, edited'),
    () => rm(ideaPath('one.md'))
  ]) {
    const before = running.posts.length
    await change()
    await nextPost(running, before)
  }
  assert.deepEqual(running.posts[0], { event: 'ideas.changed', payload: { workspaceId: 'w1' } })
})

test('notices docs/ideas/ being created, then watches inside it', async () => {
  const running = await start()
  assert.deepEqual(await running.request('ideas.list'), {
    status: 'missing-folder',
    workspaceId: 'w1',
    workspace: 'demo'
  })

  await mkdir(ideaPath(''), { recursive: true })
  await nextPost(running, 0)
  const before = running.posts.length
  await writeFile(ideaPath('first.md'), '# First')
  await nextPost(running, before)
  const view = await running.request('ideas.list')
  assert.equal(view.status === 'ready' && view.ideas[0]?.title, 'First')
})

test('does not read files for a workspace on another host', async () => {
  const running = await start('ssh:box')
  assert.deepEqual(await running.request('ideas.list'), { status: 'remote', workspaceId: 'w1', workspace: 'demo' })
})

test('opens an idea, and nothing outside docs/ideas/', async () => {
  const running = await start()
  await running.request('ideas.open', { workspaceId: 'w1', file: 'one.md' })
  assert.deepEqual(running.host.callsOf('editor.open'), [
    { workspaceId: 'w1', path: 'docs/ideas/one.md' }
  ])
  await assert.rejects(running.request('ideas.open', { workspaceId: 'w1', file: '../../secret.md' }))
  assert.equal(running.host.callsOf('editor.open').length, 1)
})

test('copies the full path of an active or done idea, and of nothing else', async () => {
  await mkdir(ideaPath('done'), { recursive: true })
  for (const file of ['föhn.md', 'done/one.md']) await writeFile(ideaPath(file), '# One')
  await writeFile(join(checkout, 'README.md'), 'not an idea')
  // Stands in for the real one, to keep out of the real clipboard.
  await program('osascript', `for last; do :; done; echo "$last" >> "${programs}/copied"`)
  const running = await start()
  const copy = (file: string, folder?: 'active' | 'done') => running.request('ideas.copyPath', { workspaceId: 'w1', file, folder })
  assert.deepEqual(await copy('föhn.md'), { status: 'copied' })
  await copy('one.md', 'done')
  await assert.rejects(copy('gone.md'))
  await assert.rejects(copy('../../README.md'))
  assert.equal(await readFile(join(programs, 'copied'), 'utf8'), `${ideaPath('föhn.md')}\n${ideaPath('done/one.md')}\n`)
})

test('adds an idea, creating docs/ideas/, and never overwrites one', async () => {
  const running = await start()
  const add = () => running.request('ideas.add', { workspaceId: 'w1', text: " Don't lose\nsonar! ", id: 'a1' })
  assert.deepEqual(await add(), { status: 'added', file: 'dont-lose-sonar.md' })
  assert.deepEqual(await add(), { status: 'added', file: 'dont-lose-sonar-2.md' })
  assert.match(
    (await readHistory(ideaPath('dont-lose-sonar.md'))).rest,
    /^# Don't lose sonar!\n\nDon't lose sonar!\n\n_Captured .+ via Lo-Edea\._\n$/
  )
  const view = await running.request('ideas.list')
  assert.equal(view.status === 'ready' && view.ideas.length, 2)
})

test('refuses an empty idea, and one for a workspace it cannot write to', async () => {
  const local = await start()
  await assert.rejects(local.request('ideas.add', { workspaceId: 'w1', text: '  ', id: 'a1' }))
  await assert.rejects(local.request('ideas.add', { workspaceId: 'gone', text: 'sonar', id: 'a1' }))
  await local.deactivate()
  const remote = await start('ssh:box')
  await assert.rejects(remote.request('ideas.add', { workspaceId: 'w1', text: 'sonar', id: 'a1' }))
  assert.deepEqual(await readdir(checkout), [])
})

test('archives an idea, which leaves the list', async () => {
  await mkdir(ideaPath(''), { recursive: true })
  await writeFile(ideaPath('one.md'), '# One')
  const running = await start()
  assert.deepEqual(await running.request('ideas.archive', { workspaceId: 'w1', file: 'one.md' }), {
    status: 'archived',
    file: 'one.md'
  })
  const view = await running.request('ideas.list')
  assert.deepEqual(view.status === 'ready' && view.ideas, [])
  assert.deepEqual(await readdir(ideaPath('archive')), ['one.md'])
})

test('sends, archives and deletes nothing outside docs/ideas/, or on another host', async () => {
  await mkdir(ideaPath(''), { recursive: true })
  await writeFile(ideaPath('one.md'), '# One')
  await writeFile(join(checkout, 'README.md'), 'keep me')
  for (const [hostId, file] of [[null, '../../README.md'], ['ssh:box', 'one.md']] as const) {
    const running = await start(hostId)
    await assert.rejects(running.request('ideas.archive', { workspaceId: 'w1', file }))
    await assert.rejects(running.request('ideas.delete', { workspaceId: 'w1', file }))
    await assert.rejects(running.request('ideas.send', { workspaceId: 'w1', file, style: 'std', where: 'here' }))
    await assert.rejects(running.request('ideas.refine', { workspaceId: 'w1', file }))
    assert.deepEqual(running.host.callsOf('agent.launch'), [])
    await running.deactivate()
  }
  assert.deepEqual((await readdir(checkout)).sort(), ['README.md', 'docs'])
  assert.deepEqual(await readdir(ideaPath('')), ['one.md'])
})

test('sends an idea to a new Claude and shows its terminal', async () => {
  await mkdir(ideaPath(''), { recursive: true })
  await writeFile(ideaPath('one.md'), '# One')
  const running = await start()
  await running.request('ideas.send', { workspaceId: 'w1', file: 'one.md', style: 'std', where: 'here' })
  const [launch] = running.host.callsOf('agent.launch') as { workspaceId: string; agent: string; prompt: string }[]
  assert.equal(launch?.workspaceId, 'w1')
  assert.equal(launch?.agent, 'claude')
  assert.match(launch?.prompt ?? '', /docs\/ideas\/one\.md/)
  assert.deepEqual(running.host.callsOf('terminal.focus'), [{ terminalId: 't1' }])
  assert.deepEqual(running.refusals, [])

  await assert.rejects(running.request('ideas.send', { workspaceId: 'w1', file: 'gone.md', style: 'std', where: 'here' }))
  assert.equal(running.host.callsOf('agent.launch').length, 1)

  await running.request('ideas.refine', { workspaceId: 'w1', file: 'one.md' })
  const refine = running.host.callsOf('agent.launch')[1] as { prompt: string }
  assert.match(refine.prompt, /docs\/ideas\/one\.md/)
  assert.notEqual(refine.prompt, launch?.prompt)
})

test('runs /dynamic-workflow and asks for the chosen size, and for no workflow with std', async () => {
  await mkdir(ideaPath(''), { recursive: true })
  await writeFile(ideaPath('one.md'), '# One')
  const running = await start()
  for (const style of ['std', 'dynamic-small', 'dynamic-medium', 'dynamic-large'] as const) {
    await running.request('ideas.send', { workspaceId: 'w1', file: 'one.md', style, where: 'here' })
  }
  const prompts = (running.host.callsOf('agent.launch') as { prompt: string }[]).map(({ prompt }) => prompt)
  assert.equal(/workflow/i.test(prompts[0]!), false)
  for (const prompt of prompts.slice(1)) {
    // Claude Code only runs a command that the prompt starts with, and none in a long prompt.
    assert.ok(prompt.startsWith('/dynamic-workflow Build the idea in `docs/ideas/one.md`.'))
    assert.ok(prompt.length < 600, `${prompt.length} characters`)
  }
  const sizesIn = (texts: string[]) => texts.map((text) => /fewer than (\d+) agents/.exec(text)?.[1])
  assert.deepEqual(sizesIn(prompts.slice(1)), ['5', '10', '50'])
  const instructions = await Promise.all(prompts.slice(1).map(instructionsOf))
  assert.deepEqual(sizesIn(instructions), ['5', '10', '50'])
  for (const text of instructions) assert.match(text, /use a workflow.+do not change any files until I agree/)
})

test('puts everything in the prompt when there is no /dynamic-workflow, as Claude Code does nothing with an unknown command', async () => {
  await writeIdeas('one.md')
  await rm(join(claudeFolder, 'commands'), { recursive: true })
  const running = await start()
  const send = () => running.request('ideas.send', { workspaceId: 'w1', file: 'one.md', style: 'dynamic-small', where: 'here' })
  await send()
  await mkdir(join(claudeFolder, 'skills/dynamic-workflow'), { recursive: true })
  await writeFile(join(claudeFolder, 'skills/dynamic-workflow/SKILL.md'), '$ARGUMENTS')
  await send()
  const [without, withSkill] = running.host.callsOf('agent.launch') as [{ prompt: string }, { prompt: string }]
  assert.match(without.prompt, /^Build the idea in `docs\/ideas\/one\.md`\. .+use a workflow.+fewer than 5 agents/)
  assert.match(withSkill.prompt, /^\/dynamic-workflow /)
})

test('renames a long file name without holding up the list, and refuses to act on it meanwhile', async () => {
  const long = 'have-slugs-that-are-unique-but-still.md'
  await mkdir(ideaPath(''), { recursive: true })
  await writeFile(ideaPath(long), '# Have slugs')
  // Answers once the test creates the file `go`.
  await program('claude', `while [ ! -e "${programs}/go" ]; do sleep 0.01; done; echo unique-idea-slugs 🐌🏷️`)
  const running = await start()
  const list = async () => {
    const view = await running.request('ideas.list')
    return view.status === 'ready' && view.ideas.map(({ file, naming }) => [file, naming])
  }
  assert.deepEqual(await list(), [[long, 'running']])
  for (const name of ['ideas.archive', 'ideas.copyPath', 'ideas.delete', 'ideas.open', 'ideas.refine', 'ideas.send'] as const) {
    await assert.rejects(running.request(name, { workspaceId: 'w1', file: long }), isConflict)
  }
  assert.deepEqual(running.host.callsOf('agent.launch'), [])
  assert.deepEqual(running.host.callsOf('editor.open'), [])

  await writeFile(join(programs, 'go'), '')
  await nextPost(running, 0)
  assert.deepEqual(await list(), [['unique-idea-slugs.md', 'idle']])
  assert.deepEqual(await readdir(ideaPath('')), ['unique-idea-slugs.md'])
  assert.equal((await readHistory(ideaPath('unique-idea-slugs.md'))).rest, '# Have slugs 🐌🏷️')
})

test('names the tab after the action and the idea, and starts the agent even when that fails', async () => {
  await mkdir(ideaPath(''), { recursive: true })
  await writeFile(ideaPath('one.md'), '# One')
  const running = await start()
  const idea = { workspaceId: 'w1', file: 'one.md' }
  assert.deepEqual(await running.request('ideas.send', { ...idea, style: 'std', where: 'here' }), { status: 'sent' })
  assert.match(running.logs.join(), /cannot name the agent's tab: Error: orca was not found/)

  await program('orca', `for arg; do echo "$arg"; done >> "${programs}/args"`)
  await running.request('ideas.refine', idea)
  await running.request('ideas.send', { ...idea, style: 'std', where: 'here' })
  assert.deepEqual((await readFile(join(programs, 'args'), 'utf8')).trim().split('\n'), [
    ...['terminal', 'rename', '--terminal', 't1', '--title', 'refine: one'],
    ...['terminal', 'rename', '--terminal', 't1', '--title', 'build: one']
  ])
  assert.equal(running.host.callsOf('agent.launch').length, 3)
  assert.equal(running.logs.length, 1)
})

test('an idea that is being saved when Orca stops the worker is not lost', async () => {
  await program('claude', `touch "${programs}/asked"; sleep 30`)
  const running = await start()
  const adding = running.request('ideas.add', { workspaceId: 'w1', text: 'Have sonar', id: 'a1' })
  adding.catch(() => {})
  const deadline = Date.now() + 5_000
  while (!(await readdir(programs)).includes('asked')) {
    assert.ok(Date.now() < deadline, 'the model was never asked')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  await running.deactivate()
  assert.deepEqual(await readdir(ideaPath('')), ['sonar.md'])
})

async function shownStates(running: TestWorker): Promise<string[]> {
  const view = await running.request('ideas.list')
  return view.status === 'ready' ? view.ideas.map(({ file, state }) => `${file} ${state}`).sort() : []
}

async function writeIdeas(...files: string[]): Promise<void> {
  await mkdir(ideaPath(''), { recursive: true })
  for (const file of files) await writeFile(ideaPath(file), `# ${file}`)
}

test('reports a state as soon as an agent does, and still knows it after a restart of the worker', async () => {
  await writeIdeas('one.md', 'two.md')
  // Orca can know a checkout by another path than the agent does.
  const link = join(programs, 'link')
  await symlink(checkout, link)
  const running = await start(null, link)
  assert.deepEqual(await shownStates(running), ['one.md normal', 'two.md normal'])

  for (const state of ['building', 'ready'] as const) {
    const before = running.posts.length
    await setState(checkout, 'one.md', state)
    await nextPost(running, before)
    assert.deepEqual(await shownStates(running), [`one.md ${state}`, 'two.md normal'])
  }
  await running.deactivate()
  assert.deepEqual(await shownStates(await start()), ['one.md ready', 'two.md normal'])
  assert.equal(await readFile(ideaPath('one.md'), 'utf8'), '# one.md')
})

test('forgets what was reported before Orca started', async () => {
  await writeIdeas('one.md', 'two.md')
  await setState(checkout, 'one.md', 'ready')
  await setState(checkout, 'two.md', 'ready')
  // The worker's parent process stands for Orca, and here that is the test runner. It did not run in 1970.
  const [folder] = await readdir(states)
  for (const name of await readdir(join(states, folder!))) {
    const path = join(states, folder!, name)
    if ((await readFile(path, 'utf8')).includes('one.md')) await utimes(path, 1, 1)
  }
  const running = await start()
  assert.deepEqual(await shownStates(running), ['one.md normal', 'two.md ready'])
  assert.deepEqual(running.logs, [])
})

test('reads how long ago Orca started', () => {
  assert.equal(elapsedMs('   00:07\n'), 7_000)
  assert.equal(elapsedMs('09:15:39'), ((9 * 60 + 15) * 60 + 39) * 1000)
  assert.equal(elapsedMs('2-01:00:00'), 49 * 3_600_000)
  assert.throws(() => elapsedMs(''))
})

test('finishing an idea moves it to done/, and a new one with its name starts out normal', async () => {
  await writeIdeas('sonar.md')
  await setState(checkout, 'sonar.md', 'ready')
  const running = await start()
  assert.deepEqual(await running.request('ideas.finish', { workspaceId: 'w1', file: 'sonar.md' }), {
    status: 'finished',
    file: 'sonar.md'
  })
  assert.deepEqual(await readdir(ideaPath('done')), ['sonar.md'])

  const add = () => running.request('ideas.add', { workspaceId: 'w1', text: 'Have sonar', id: 'a1' })
  assert.deepEqual(await add(), { status: 'added', file: 'sonar.md' })
  assert.deepEqual(await shownStates(running), ['sonar.md normal'])

  // Taken away behind the plugin's back, so its state is still around.
  await setState(checkout, 'sonar.md', 'ready')
  await rm(ideaPath('sonar.md'))
  await add()
  assert.deepEqual(await shownStates(running), ['sonar.md normal'])
})

test('the prompt asks for a build after an agreed plan, has the agent report its progress, and finish only when told the idea is good', async () => {
  await writeIdeas('one.md')
  const running = await start()
  await running.request('ideas.send', { workspaceId: 'w1', file: 'one.md', style: 'std', where: 'here' })
  const [{ prompt }] = running.host.callsOf('agent.launch') as [{ prompt: string }]
  assert.match(prompt, /^Build the idea in `docs\/ideas\/one\.md`/)
  assert.match(prompt, /asking me whether to build it, and do not change any files until I agree/)
  assert.match(prompt, /First, call the `mark_idea` tool .+ `one\.md` and the state `building`/)
  assert.match(prompt, /mark it `ready`/)
  assert.match(prompt, /Once I agree, mark it `building` again with the plan in one line as the note/)
  assert.match(prompt, /mark it `building` with that as the note before you fix it/)
  assert.match(prompt, /its history, .+ so never change it/)
  assert.match(prompt, /Only when I say it is good, call the `finish_idea` tool/)
})

test('an idea counts as being built from the moment an agent starts on it, to plan or to refine it', async () => {
  await writeIdeas('one.md', 'two.md', 'three.md')
  const running = await start()
  await running.request('ideas.send', { workspaceId: 'w1', file: 'one.md', style: 'std', where: 'here' })
  await running.request('ideas.refine', { workspaceId: 'w1', file: 'two.md' })
  assert.deepEqual(await shownStates(running), ['one.md building', 'three.md normal', 'two.md building'])
  const refine = running.host.callsOf('agent.launch')[1] as { prompt: string }
  assert.match(refine.prompt, /First, call the `mark_idea` tool .+ `two\.md` and the state `building`/)
  assert.match(refine.prompt, /When the file is done, .+ mark the idea `normal`, with what was decided as the note/)
  assert.match(refine.prompt, /keep its name, the front matter at the top as it is,/)
  for (const [file, event] of [['one.md', 'send'], ['two.md', 'refine']] as const) {
    const { history, rest } = await readHistory(ideaPath(file))
    assert.equal(rest, `# ${file}`)
    assert.deepEqual(eventsOf(history), [{ event }])
  }

  // An agent that never got going, such as when its tab was closed at once.
  const [folder] = await readdir(states)
  const minuteAgo = Date.now() / 1000 - 61
  for (const name of await readdir(join(states, folder!))) await utimes(join(states, folder!, name), minuteAgo, minuteAgo)
  assert.equal((await readStates(checkout, 0)).size, 0)
})

test('an idea stays normal when no agent could be started on it', async () => {
  await writeIdeas('one.md')
  const running = await start()
  await assert.rejects(running.request('ideas.send', { workspaceId: 'w1', file: 'gone.md', style: 'std', where: 'here' }))
  running.host.respond('agent.launch', () => {
    throw hostError('action_failed', 'no claude')
  })
  await assert.rejects(running.request('ideas.send', { workspaceId: 'w1', file: 'one.md', style: 'std', where: 'here' }))
  assert.deepEqual(await shownStates(running), ['one.md normal'])
  assert.equal(await readFile(ideaPath('one.md'), 'utf8'), '# one.md')
})

test('the panel goes by what agents report now, not by the history', async () => {
  await mkdir(ideaPath(''), { recursive: true })
  await writeFile(ideaPath('one.md'), '---\nhistory:\n  - { at: 2026-12-25T09:00:00Z, event: ready, note: "ok" }\n---\n# One\n')
  assert.deepEqual(await shownStates(await start()), ['one.md normal'])
})

/** Starts the real MCP server as an agent in that terminal does; an empty one is an agent outside Orca. */
function agent(terminalId = 't1') {
  const server = spawn('node', [fileURLToPath(new URL('./mcp.ts', import.meta.url))], {
    cwd: checkout,
    env: { ...process.env, ORCA_TERMINAL_HANDLE: terminalId },
    stdio: ['pipe', 'pipe', 'inherit']
  })
  const answers = createInterface({ input: server.stdout })[Symbol.asyncIterator]()
  const closed = once(server, 'close')
  return {
    async call(name: string, input: object): Promise<string> {
      const request = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }
      server.stdin.write(`${JSON.stringify(request)}\n`)
      const { result } = JSON.parse((await answers.next()).value!)
      assert.equal(result.isError, false, result.content[0].text)
      return result.content[0].text
    },
    async kill(signal: 'SIGTERM' | 'SIGKILL') {
      server.kill(signal)
      await closed
    }
  }
}

test('an agent that is killed while it works leaves one `stopped` in the history', async () => {
  await writeIdeas('one.md', 'two.md')
  await mkdir(join(checkout, '.git'))
  const running = await start()
  const { call, kill } = agent()
  await call('mark_idea', { file: 'one.md', state: 'building', note: 'planning' })
  await call('mark_idea', { file: 'two.md', state: 'ready', note: 'tests pass' })
  assert.deepEqual(await shownStates(running), ['one.md building', 'two.md ready'])
  await kill('SIGKILL')
  for (let times = 0; times < 2; times++) {
    const lists = await Promise.all([shownStates(running), shownStates(running)])
    assert.deepEqual(lists[1], ['one.md normal', 'two.md ready'])
  }
  const events = async (file: string) => (await readHistory(ideaPath(file))).history.map(({ event }) => event)
  assert.deepEqual(await events('one.md'), ['building', 'stopped'])
  assert.deepEqual(await events('two.md'), ['ready'])
})

test('one file tells the whole life of an idea', async () => {
  await mkdir(join(checkout, '.git'))
  await program('claude', 'echo sonar 🚢📡')
  const running = await start()
  const { file } = await running.request('ideas.add', { workspaceId: 'w1', text: 'Have sonar', id: 'a1' })
  const before = (await readHistory(ideaPath(file))).rest
  await running.request('ideas.send', { workspaceId: 'w1', file, style: 'std', where: 'here' })
  const { call, kill } = agent()
  await call('mark_idea', { file, state: 'building', note: 'Planning it with the user' })
  await call('mark_idea', { file, state: 'building', note: 'Plan: add src/sonar.ts, checked by a test' })
  await call('mark_idea', { file, state: 'ready', note: 'It pings; all tests pass' })
  await call('mark_idea', { file, state: 'building', note: 'User: it pings "twice"' })
  await call('mark_idea', { file, state: 'ready', note: 'Pings once: fixed & tested' })
  // So that there is some time to measure.
  await new Promise((resolve) => setTimeout(resolve, 1_100))
  await running.request('ideas.finish', { workspaceId: 'w1', file })
  await kill('SIGTERM')

  const { history, rest } = await readHistory(ideaPath(`done/${file}`))
  assert.equal(rest, before)
  assert.deepEqual(eventsOf(history), [
    { event: 'captured', via: 'Lo-Edea' },
    { event: 'emojis', emojis: '🚢📡' },
    { event: 'send' },
    { event: 'building', note: 'Planning it with the user' },
    { event: 'building', note: 'Plan: add src/sonar.ts, checked by a test' },
    { event: 'ready', note: 'It pings; all tests pass' },
    { event: 'building', note: 'User: it pings "twice"' },
    { event: 'ready', note: 'Pings once: fixed & tested' },
    { event: 'done' }
  ])
  const timeOf = (event: string, entries: ReadEntry[]) => new Date(entries.find((entry) => entry.event === event)!.at).getTime()
  const seconds = (timeOf('done', history) - timeOf('captured', history)) / 1000
  assert.ok(seconds >= 1 && seconds < 60, `${seconds} s from captured to done`)
  assert.deepEqual(running.logs, ["cannot name the agent's tab: Error: orca was not found"])
})

test('lists done ideas apart, leaves their names and emojis alone, and opens one', async () => {
  await mkdir(ideaPath('done'), { recursive: true })
  const long = 'one-two-three-four-five-six-seven.md'
  await writeFile(ideaPath(`done/${long}`), '# Old one\n')
  await writeFile(ideaPath('sonar.md'), '# Sonar 📡🚢\n')
  const running = await start()
  const list = async () => {
    const view = await running.request('ideas.list')
    assert.equal(view.status, 'ready')
    return view as Extract<typeof view, { status: 'ready' }>
  }
  assert.deepEqual((await list()).done.map(({ file }) => file), [long])
  await running.request('ideas.finish', { workspaceId: 'w1', file: 'sonar.md' })
  const { ideas, done } = await list()
  assert.deepEqual([ideas, done.length], [[], 2])
  assert.equal(await readFile(ideaPath(`done/${long}`), 'utf8'), '# Old one\n')

  await running.request('ideas.open', { workspaceId: 'w1', file: long, folder: 'done' })
  assert.deepEqual(running.host.callsOf('editor.open'), [{ workspaceId: 'w1', path: `docs/ideas/done/${long}` }])
  await assert.rejects(running.request('ideas.open', { workspaceId: 'w1', file: '../sonar.md', folder: 'done' }))
})

const show = (running: TestWorker, file: string) => running.request('ideas.showAgent', { workspaceId: 'w1', file })

test('shows the pane of the agent it started, before and after that agent takes the mark over', async () => {
  await writeIdeas('one.md')
  await mkdir(join(checkout, '.git'))
  const running = await start()
  await running.request('ideas.send', { workspaceId: 'w1', file: 'one.md', style: 'std', where: 'here' })
  const focused = () => running.host.callsOf('terminal.focus').splice(1)
  assert.deepEqual(await show(running, 'one.md'), { status: 'shown' })
  assert.deepEqual(focused(), [{ terminalId: 't1' }])

  const { call, kill } = agent()
  await call('mark_idea', { file: 'one.md', state: 'building', note: 'planning' })
  await show(running, 'one.md')
  assert.deepEqual(focused(), [{ terminalId: 't1' }, { terminalId: 't1' }])
  await kill('SIGTERM')
})

test('shows the pane of an agent that marked an idea itself, but only while it is building', async () => {
  await writeIdeas('one.md', 'two.md')
  await mkdir(join(checkout, '.git'))
  const running = await start()
  const { call, kill } = agent('t7')
  await call('mark_idea', { file: 'one.md', state: 'building', note: 'planning' })
  await call('mark_idea', { file: 'two.md', state: 'ready', note: 'tests pass' })
  await show(running, 'one.md')
  await assert.rejects(show(running, 'two.md'), /no agent is working on it any more/)
  await kill('SIGKILL')
  await assert.rejects(show(running, 'one.md'), /no agent is working on it any more/)
  assert.deepEqual(running.host.callsOf('terminal.focus'), [{ terminalId: 't7' }])
})

test("says why it cannot show an agent's pane", async () => {
  await writeIdeas('one.md', 'two.md')
  await mkdir(join(checkout, '.git'))
  const running = await start()
  const inside = agent()
  await inside.call('mark_idea', { file: 'one.md', state: 'building', note: 'planning' })
  running.host.respond('terminal.focus', () => {
    throw hostError('action_failed', 'no such terminal')
  })
  await assert.rejects(show(running, 'one.md'), /its pane cannot be shown and may be closed \(.*no such terminal.*\)/)
  running.host.respond('terminal.focus', { focused: false })
  await assert.rejects(show(running, 'one.md'), /Orca did not switch to its pane/)

  const outside = agent('')
  await outside.call('mark_idea', { file: 'two.md', state: 'building', note: 'planning' })
  await assert.rejects(show(running, 'two.md'), /does not know its terminal/)
  assert.equal(running.host.callsOf('terminal.focus').length, 2)
  await inside.kill('SIGTERM')
  await outside.kill('SIGTERM')
})

type Create = { projectId: string; name: string; agent: string; prompt: string; open: boolean }

/** As `start`, for a checkout that new worktrees would share their ideas with, in a project that Orca knows. */
async function startInProject(row: { projectId?: string | null; hostId?: string | null } = {}): Promise<TestWorker> {
  await mkdir(join(checkout, '.git'), { recursive: true })
  const running = await start()
  const workspace = { id: 'w1', kind: 'worktree', name: 'main', project: 'demo', projectId: 'p1', path: checkout, branch: 'main', hostId: null }
  running.host.respond('workspace.list', { workspaces: [{ ...workspace, ...row }], truncated: false })
  running.host.respond('workspace.create', { workspaceId: 'w2', terminalId: 't2' })
  return running
}

const sendToNew = (running: TestWorker, file = 'one.md', style: BuildStyle = 'std') =>
  running.request('ideas.send', { workspaceId: 'w1', file, style, where: 'new-worktree' })

const createsOf = (running: TestWorker) => running.host.callsOf('workspace.create') as Create[]

test('builds an idea in a new worktree named after it, marks it and shows its agent', async () => {
  await writeIdeas('one.md')
  await program('orca', `for arg; do echo "$arg"; done >> "${programs}/args"`)
  const running = await startInProject()
  assert.deepEqual(await sendToNew(running), { status: 'sent' })
  const [create] = createsOf(running)
  assert.deepEqual(create, { projectId: 'p1', name: 'one', agent: 'claude', prompt: create?.prompt, open: true })
  assert.equal(createsOf(running).length, 1)
  assert.deepEqual(running.host.callsOf('agent.launch'), [])
  assert.deepEqual(running.host.callsOf('terminal.focus'), [{ terminalId: 't2' }])
  assert.deepEqual((await readFile(join(programs, 'args'), 'utf8')).trim().split('\n'), [
    ...['terminal', 'rename', '--terminal', 't2', '--title', 'build: one']
  ])
  assert.deepEqual(await shownStates(running), ['one.md building'])
  assert.deepEqual(eventsOf((await readHistory(ideaPath('one.md'))).history), [{ event: 'send' }])
  assert.deepEqual([running.refusals, running.logs], [[], []])
})

test('tells the agent in a new worktree where the ideas are, and to commit but ask what to do with the branch', async () => {
  await writeIdeas('one.md')
  const running = await startInProject()
  for (const style of ['std', 'dynamic-small', 'dynamic-medium', 'dynamic-large'] as const) await sendToNew(running, 'one.md', style)
  const prompts = createsOf(running).map(({ prompt }) => prompt)
  assert.deepEqual(prompts.map((prompt) => prompt.startsWith('/dynamic-workflow ')), [false, true, true, true])
  const instructions = await Promise.all(prompts.map(instructionsOf))
  for (const prompt of instructions) {
    // Full, though the panel is in the main checkout itself.
    assert.ok(prompt.startsWith(`Build the idea in \`${ideaPath('one.md')}\`. That file is in the project's main checkout`))
    assert.ok(prompt.includes(`move the file to \`${ideaPath('done')}/\``))
    assert.match(prompt, /Only when I say it is good, commit the work on this worktree's own branch.+ call the `finish_idea` tool/)
    assert.match(prompt, /ask me whether to merge the branch, open a pull request or leave it as it is, and do none of those until I answer\.\s*$/)
  }
  assert.deepEqual(instructions.map((prompt) => /use a workflow.*fewer than (\d+) agents/.exec(prompt)?.[1]), [undefined, '5', '10', '50'])
})

test('sends an idea to its own workspace without a word about a branch, and makes no worktree', async () => {
  await writeIdeas('one.md')
  const running = await startInProject()
  await running.request('ideas.send', { workspaceId: 'w1', file: 'one.md', style: 'std', where: 'here' })
  const [{ prompt }] = running.host.callsOf('agent.launch') as [{ prompt: string }]
  assert.match(prompt, /^Build the idea in `docs\/ideas\/one\.md`\. First,/)
  assert.equal(/commit|branch|pull request/.test(prompt), false)
  assert.deepEqual(createsOf(running), [])
})

test('an idea sent to a new worktree stays marked while a setup script keeps its agent waiting, but not for ever', async () => {
  await writeIdeas('one.md', 'two.md')
  const running = await startInProject()
  await sendToNew(running)
  await running.request('ideas.send', { workspaceId: 'w1', file: 'two.md', style: 'std', where: 'here' })
  const [folder] = await readdir(states)
  const age = async (minutes: number): Promise<void> => {
    const then = Date.now() / 1000 - minutes * 60
    for (const name of await readdir(join(states, folder!))) await utimes(join(states, folder!, name), then, then)
  }
  await age(9)
  assert.deepEqual([...(await readStates(checkout, 0))], [['one.md', 'building']])
  await age(11)
  assert.equal((await readStates(checkout, 0)).size, 0)
})

test('leaves the mark to the agent when Orca does not name its terminal', async () => {
  await writeIdeas('one.md')
  const running = await startInProject()
  running.host.respond('workspace.create', { workspaceId: 'w2' })
  assert.deepEqual(await sendToNew(running), { status: 'sent' })
  assert.deepEqual(running.host.callsOf('terminal.focus'), [])
  assert.deepEqual(await shownStates(running), ['one.md normal'])
  assert.deepEqual(eventsOf((await readHistory(ideaPath('one.md'))).history), [{ event: 'send' }])
  assert.deepEqual(running.logs, [])
})

test('names the host of the project when Orca does', async () => {
  await writeIdeas('one.md')
  const running = await startInProject({ hostId: 'local' })
  await sendToNew(running)
  assert.equal((createsOf(running)[0] as Create & { hostId?: string }).hostId, 'local')
})

test('makes no worktree for an idea that is gone, without a project, or where it would not have the ideas', async () => {
  await writeIdeas('one.md')
  const running = await startInProject()
  await assert.rejects(sendToNew(running, 'gone.md'), /it is gone/)
  await assert.rejects(sendToNew(running, '../../README.md'))
  // As in a submodule.
  await rm(join(checkout, '.git'), { recursive: true })
  await assert.rejects(sendToNew(running), /would not have the ideas/)
  await writeFile(join(checkout, '.git'), 'gitdir: ../.git/modules/part\n')
  await assert.rejects(sendToNew(running), /would not have the ideas/)
  await rm(join(checkout, '.git'))
  assert.deepEqual(createsOf(running), [])
  await running.deactivate()

  for (const projectId of [null, undefined]) {
    const homeless = await startInProject({ projectId })
    await assert.rejects(sendToNew(homeless), /Orca has no project for demo/)
    assert.deepEqual(createsOf(homeless), [])
    assert.deepEqual(await shownStates(homeless), ['one.md normal'])
    await homeless.deactivate()
  }
  assert.equal(await readFile(ideaPath('one.md'), 'utf8'), '# one.md')
})

test('an idea stays normal when Orca cannot make a worktree, and the panel hears why', async () => {
  await writeIdeas('one.md')
  const running = await startInProject()
  running.host.respond('workspace.create', () => {
    throw hostError('action_failed', 'no such base branch')
  })
  // Twice: a failure must not get in the way of another try.
  for (let times = 0; times < 2; times++) await assert.rejects(sendToNew(running), /no such base branch/)
  assert.equal(createsOf(running).length, 2)
  assert.deepEqual(await shownStates(running), ['one.md normal'])
  assert.equal(await readFile(ideaPath('one.md'), 'utf8'), '# one.md')
})

test('makes one worktree when asked again while Orca is still at it, as after the panel gave up waiting', async () => {
  await writeIdeas('one.md', 'two.md')
  const running = await startInProject()
  let finish = (): void => {}
  const slow = new Promise<void>((resolve) => (finish = resolve))
  running.host.respond('workspace.create', async () => {
    await slow
    return { workspaceId: 'w2', terminalId: 't2' }
  })
  const first = sendToNew(running)
  const other = sendToNew(running, 'two.md')
  const deadline = Date.now() + 5_000
  while (createsOf(running).length < 2) {
    assert.ok(Date.now() < deadline, 'Orca was never asked')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  // Were it not refused, it would wait for Orca as well.
  const waited = new Promise((resolve) => setTimeout(resolve, 1_000, 'not refused'))
  await assert.rejects(Promise.race([sendToNew(running), waited]), isConflict).finally(finish)
  assert.deepEqual(await Promise.all([first, other]), [{ status: 'sent' }, { status: 'sent' }])
  assert.equal(createsOf(running).length, 2)
  assert.deepEqual(await shownStates(running), ['one.md building', 'two.md building'])
})
