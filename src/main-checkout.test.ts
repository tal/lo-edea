// Runs against real Git repositories and worktrees in a temporary folder: the panel's worker and the agents' MCP server
// both have to end up in the main checkout.
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, assert, beforeEach, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import { mainCheckout, newWorktreesShareIdeas } from './main-checkout'
import { readStates } from './states'
import { eventsOf, readHistory } from './test-history'
import * as main from './worker'

const SERVER = fileURLToPath(new URL('./mcp.ts', import.meta.url))

let root = ''
let project = ''
let linked = ''
let worker: TestWorker | undefined

/** Away from the user's own Git settings, such as signing and hooks. */
async function git(folder: string, ...args: string[]): Promise<string> {
  const who = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'protocol.file.allow=always']
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }
  for (const name of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)$/.test(name)) delete env[name as keyof typeof env]
  return (await promisify(execFile)('git', ['-C', folder, ...who, ...args], { env })).stdout.trim()
}

const ideaIn = (checkout: string, file = ''): string => join(checkout, 'docs/ideas', file)

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'lo-edea-main-')))
  project = join(root, 'project')
  linked = join(root, 'linked')
  for (const folder of ['project', 'programs', 'states']) await mkdir(join(root, folder))
  process.env.LO_EDEA_PROGRAMS = join(root, 'programs')
  process.env.LO_EDEA_STATES = join(root, 'states')
  // For the commits that the worker and the MCP server make.
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' })
  for (const who of ['AUTHOR', 'COMMITTER']) Object.assign(process.env, { [`GIT_${who}_NAME`]: 'Test', [`GIT_${who}_EMAIL`]: 'test@example.com' })
  await git(project, 'init', '-q', '-b', 'main')
  await mkdir(ideaIn(project), { recursive: true })
  await writeFile(ideaIn(project, 'stale.md'), '# Stale 🥖🧀\n')
  await git(project, 'add', '.')
  await git(project, 'commit', '-q', '-m', 'start')
  await git(project, 'worktree', 'add', '-q', '-b', 'feature', linked)
  // As in real life: main moved on, and the worktree still has what it started with.
  await rename(ideaIn(project, 'stale.md'), ideaIn(project, 'sonar.md'))
  await writeFile(ideaIn(project, 'sonar.md'), '# Sonar 📡🚢\n')
})
afterEach(async () => {
  await worker?.deactivate()
  worker = undefined
  await rm(root, { recursive: true, force: true })
})

/** The worktree's own copies are nobody's business. */
async function assertUntouched(): Promise<void> {
  assert.deepEqual(await readdir(ideaIn(linked)), ['stale.md'])
  assert.equal(await readFile(ideaIn(linked, 'stale.md'), 'utf8'), '# Stale 🥖🧀\n')
}

const row = (id: string, path: string, hostId: string | null = null) =>
  ({ id, kind: 'worktree', name: id, project: 'demo', projectId: 'p1', path, branch: id, hostId })

/** With the linked worktree in focus. */
async function start(workspaces = [row('main', project), row('feature', linked)]): Promise<TestWorker> {
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'feature', branch: 'feature', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces, truncated: false },
      'workspace.open': { opened: true },
      'editor.open': { opened: true },
      'agent.launch': { terminalId: 't1' },
      'terminal.focus': { focused: true }
    }
  })
  worker = await mountWorker(main, { host })
  return worker
}

async function filesShown(running: TestWorker) {
  const view = await running.request('ideas.list')
  assert.equal(view.status, 'ready')
  if (view.status !== 'ready') throw new Error('unreachable')
  return { ideas: view.ideas.map(({ file }) => file).sort(), done: view.done.map(({ file }) => file).sort() }
}

test('finds the main checkout of a linked worktree, also with relative paths or through a link', async () => {
  assert.equal(await mainCheckout(linked), project)
  assert.equal(await mainCheckout(project), project)
  await symlink(linked, join(root, 'link'))
  assert.equal(await mainCheckout(join(root, 'link')), project)

  await writeFile(join(linked, '.git'), 'gitdir: ../project/.git/worktrees/linked\n')
  assert.equal(await mainCheckout(linked), project)
  await mkdir(join(root, 'deep/er'), { recursive: true })
  await symlink(linked, join(root, 'deep/er/link'))
  assert.equal(await mainCheckout(join(root, 'deep/er/link')), project)
})

test('a plain folder, a submodule and a worktree of a bare repository keep their own ideas', async () => {
  assert.equal(await mainCheckout(join(root, 'programs')), join(root, 'programs'))
  assert.equal(await mainCheckout(join(root, 'gone')), join(root, 'gone'))

  await git(project, 'submodule', '--quiet', 'add', project, 'part')
  assert.match(await readFile(join(project, 'part/.git'), 'utf8'), /^gitdir: /)
  assert.equal(await mainCheckout(join(project, 'part')), join(project, 'part'))

  // The second is a popular way to keep only worktrees around.
  for (const [name, gitFolder] of [['one', 'bare.git'], ['two', 'around/.git']] as const) {
    await git(root, 'clone', '-q', '--bare', project, join(root, gitFolder))
    await git(join(root, gitFolder), 'worktree', 'add', '-q', join(root, name), 'main')
    assert.equal(await mainCheckout(join(root, name)), join(root, name))
  }
  // Where Git keeps that setting once worktrees have settings of their own.
  await git(join(root, 'around/.git'), 'config', 'extensions.worktreeConfig', 'true')
  await git(join(root, 'around/.git'), 'config', '--unset', 'core.bare')
  await git(join(root, 'around/.git'), 'config', '--worktree', 'core.bare', 'true')
  assert.equal(await mainCheckout(join(root, 'two')), join(root, 'two'))
})

test('knows which projects share their ideas with a new worktree', async () => {
  assert.equal(await newWorktreesShareIdeas(project), 'yes')
  await git(project, 'submodule', '--quiet', 'add', project, 'part')
  await git(root, 'clone', '-q', '--bare', project, join(root, 'around/.git'))
  await git(join(root, 'around/.git'), 'worktree', 'add', '-q', join(root, 'around/one'), 'main')
  for (const folder of ['project/part', 'around/one', 'around', 'programs', 'gone']) {
    assert.equal(await newWorktreesShareIdeas(join(root, folder)), 'no', folder)
  }
})

test('the panel lists, adds, finishes and archives in the main checkout', async () => {
  const running = await start()
  assert.deepEqual(await filesShown(running), { ideas: ['sonar.md'], done: [] })

  const added = await running.request('ideas.add', { workspaceId: 'feature', text: 'Have radar', id: 'a1' })
  assert.equal(added.file, 'radar.md')
  await running.request('ideas.finish', { workspaceId: 'feature', file: 'sonar.md' })
  assert.deepEqual(await filesShown(running), { ideas: ['radar.md'], done: ['sonar.md'] })
  await running.request('ideas.archive', { workspaceId: 'feature', file: 'radar.md' })
  assert.deepEqual((await readdir(ideaIn(project))).sort(), ['archive', 'done'])
  assert.deepEqual(await readdir(ideaIn(project, 'archive')), ['radar.md'])
  assert.equal(await git(project, 'log', '--format=%s', 'main'), 'Archive idea: radar\nAdd idea: radar\nstart')
  assert.equal(await git(linked, 'log', '--format=%s', 'feature'), 'start')
  // What only the worktree has is no idea to act on. Delete is tried here alone, as it would use the real Trash.
  for (const name of ['ideas.archive', 'ideas.finish', 'ideas.delete'] as const) {
    await assert.rejects(running.request(name, { workspaceId: 'feature', file: 'stale.md' }))
  }
  await assert.rejects(running.request('ideas.send', { workspaceId: 'feature', file: 'stale.md', style: 'std', where: 'here' }))
  await assertUntouched()
  assert.deepEqual(running.refusals, [])
})

test('the panel hears of changes in the main checkout', async () => {
  const running = await start()
  await running.request('ideas.list')
  await writeFile(ideaIn(project, 'radar.md'), '# Radar 📡🛩️\n')
  for (const deadline = Date.now() + 5_000; running.posts.length === 0; await new Promise((done) => setTimeout(done, 20))) {
    assert.ok(Date.now() < deadline, 'the watcher never reported the change')
  }
  assert.deepEqual(running.posts[0], { event: 'ideas.changed', payload: { workspaceId: 'feature' } })
  assert.deepEqual((await filesShown(running)).ideas, ['radar.md', 'sonar.md'])
})

test('opening an idea goes to the main workspace, and says so when Orca does not have it', async () => {
  // Orca can know the main checkout by another path than Git does.
  const link = join(root, 'link')
  await symlink(project, link)
  const running = await start([row('far', project, 'ssh:box'), row('main', link), row('feature', linked)])
  await mkdir(ideaIn(project, 'done'))
  await writeFile(ideaIn(project, 'done/old.md'), '# Old\n')
  await running.request('ideas.open', { workspaceId: 'feature', file: 'sonar.md' })
  await running.request('ideas.open', { workspaceId: 'feature', file: 'old.md', folder: 'done' })
  assert.deepEqual(running.host.callsOf('workspace.open'), [{ workspaceId: 'main' }, { workspaceId: 'main' }])
  assert.deepEqual(running.host.callsOf('editor.open'), [
    { workspaceId: 'main', path: 'docs/ideas/sonar.md' },
    { workspaceId: 'main', path: 'docs/ideas/done/old.md' }
  ])
  // From the main workspace itself there is nowhere to go.
  await running.request('ideas.open', { workspaceId: 'main', file: 'sonar.md' })
  assert.equal(running.host.callsOf('workspace.open').length, 2)
  assert.equal(running.host.callsOf('editor.open').length, 3)
  assert.deepEqual(running.refusals, [])
  await running.deactivate()

  const alone = await start([row('feature', linked)])
  await assert.rejects(alone.request('ideas.open', { workspaceId: 'feature', file: 'sonar.md' }), /main checkout, .+project, which is not a workspace in Orca/)
  assert.deepEqual(alone.host.callsOf('editor.open'), [])
})

test('an agent starts in the worktree, is told the full path, and its idea is being built in every workspace', async () => {
  const running = await start()
  await running.request('ideas.send', { workspaceId: 'feature', file: 'sonar.md', style: 'std', where: 'here' })
  await running.request('ideas.refine', { workspaceId: 'feature', file: 'sonar.md' })
  const launches = running.host.callsOf('agent.launch') as { workspaceId: string; prompt: string }[]
  for (const { workspaceId, prompt } of launches) {
    assert.equal(workspaceId, 'feature')
    assert.ok(prompt.includes(`the idea in \`${ideaIn(project, 'sonar.md')}\``))
    assert.match(prompt, /The code to work on is in the worktree you started in/)
    assert.match(prompt, /`mark_idea` tool .+ with `sonar\.md`/)
  }
  assert.ok(launches[0]!.prompt.includes(`move the file to \`${ideaIn(project, 'done')}/\``))
  assert.deepEqual([...(await readStates(project, 0))], [['sonar.md', 'building']])
  assert.deepEqual(eventsOf((await readHistory(ideaIn(project, 'sonar.md'))).history), [{ event: 'send' }, { event: 'refine' }])

  await running.request('ideas.send', { workspaceId: 'main', file: 'sonar.md', style: 'std', where: 'here' })
  const { prompt } = running.host.callsOf('agent.launch')[2] as { prompt: string }
  assert.match(prompt, /^Build the idea in `docs\/ideas\/sonar\.md`\. First,/)
  await assertUntouched()
})

test('a new worktree made from a linked one belongs to the same project and uses the same ideas', async () => {
  const running = await start()
  running.host.respond('workspace.create', { workspaceId: 'new', terminalId: 't2' })
  const send = (file: string) => running.request('ideas.send', { workspaceId: 'feature', file, style: 'std', where: 'new-worktree' })
  await assert.rejects(send('stale.md'), /it is gone/)
  await send('sonar.md')
  const creates = running.host.callsOf('workspace.create') as { projectId: string; name: string; prompt: string }[]
  assert.deepEqual(creates.map(({ projectId, name }) => [projectId, name]), [['p1', 'sonar']])
  assert.ok(creates[0]!.prompt.startsWith(`Build the idea in \`${ideaIn(project, 'sonar.md')}\`. That file is in the project's main checkout`))
  assert.deepEqual([...(await readStates(project, 0))], [['sonar.md', 'building']])
  assert.deepEqual(eventsOf((await readHistory(ideaIn(project, 'sonar.md'))).history), [{ event: 'send' }])
  await assertUntouched()
})

test('the tools of an agent in the worktree work on the main checkout', async () => {
  await mkdir(join(linked, 'src'))
  const server = spawn('node', [SERVER], {
    cwd: join(linked, 'src'),
    env: { ...process.env, ORCA_TERMINAL_HANDLE: 't1' },
    stdio: ['pipe', 'pipe', 'inherit']
  })
  let output = ''
  server.stdout.on('data', (chunk) => (output += chunk))
  const calls = [
    ['add_idea', { idea: 'Have radar' }],
    ['mark_idea', { file: ideaIn(project, 'sonar.md'), state: 'ready', note: 'tests pass' }],
    ['mark_idea', { file: 'radar.md', state: 'building', note: 'planning' }],
    ['finish_idea', { file: 'docs/ideas/sonar.md' }],
    ['finish_idea', { file: 'stale.md' }],
    ['finish_idea', { file: ideaIn(linked, 'stale.md') }]
  ].map(([name, input], id) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: input } }))
  server.stdin.end(`${calls.join('\n')}\n`)
  assert.deepEqual(await once(server, 'close'), [0, null])

  const results = output.trim().split('\n').map((line) => JSON.parse(line).result)
  assert.deepEqual(results.slice(0, 4).map(({ content }) => content[0].text), [
    `Saved ${ideaIn(project, 'radar.md')}`,
    `Marked ${ideaIn(project, 'sonar.md')} as ready`,
    `Marked ${ideaIn(project, 'radar.md')} as building`,
    `Moved to ${ideaIn(project, 'done/sonar.md')}`
  ])
  assert.deepEqual(results.map(({ isError }) => isError), [false, false, false, false, true, true])
  assert.deepEqual((await readdir(ideaIn(project))).sort(), ['done', 'radar.md'])
  assert.equal(await git(project, 'log', '--format=%s', 'main'), 'Add idea: radar\nstart')
  // The last one is written as the agent ends.
  assert.deepEqual(eventsOf((await readHistory(ideaIn(project, 'radar.md'))).history), [
    { event: 'captured', via: 'Lo-Edea (agent)' },
    { event: 'building', note: 'planning' },
    { event: 'stopped' }
  ])
  await assertUntouched()
})
