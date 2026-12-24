// Runs src/worker.ts over a mock host, against real folders in a temporary directory.
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import * as main from './worker'

let checkout = ''
let worker: TestWorker | undefined

beforeEach(async () => {
  checkout = await realpath(await mkdtemp(join(tmpdir(), 'lo-edea-')))
})
afterEach(async () => {
  await worker?.deactivate()
  worker = undefined
  await rm(checkout, { recursive: true, force: true })
})

async function start(hostId: string | null = null): Promise<TestWorker> {
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'w1', kind: 'worktree', name: 'main', project: 'demo', path: checkout, branch: 'main', hostId }],
        truncated: false
      },
      'editor.open': { opened: true }
    }
  })
  worker = await mountWorker(main, { host })
  return worker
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
  assert.deepEqual(await running.request('ideas.list'), { status: 'remote', workspace: 'demo' })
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

test('adds an idea, creating docs/ideas/, and never overwrites one', async () => {
  const running = await start()
  const add = () => running.request('ideas.add', { workspaceId: 'w1', text: " Don't lose\nsonar! " })
  assert.deepEqual(await add(), { status: 'added', file: 'dont-lose-sonar.md' })
  assert.deepEqual(await add(), { status: 'added', file: 'dont-lose-sonar-2.md' })
  assert.match(
    await readFile(ideaPath('dont-lose-sonar.md'), 'utf8'),
    /^# Don't lose sonar!\n\nDon't lose sonar!\n\n_Captured .+ via Lo-Edea\._\n$/
  )
  const view = await running.request('ideas.list')
  assert.equal(view.status === 'ready' && view.ideas.length, 2)
})

test('refuses an empty idea, and one for a workspace it cannot write to', async () => {
  const local = await start()
  await assert.rejects(local.request('ideas.add', { workspaceId: 'w1', text: '  ' }))
  await assert.rejects(local.request('ideas.add', { workspaceId: 'gone', text: 'sonar' }))
  await local.deactivate()
  const remote = await start('ssh:box')
  await assert.rejects(remote.request('ideas.add', { workspaceId: 'w1', text: 'sonar' }))
  assert.deepEqual(await readdir(checkout), [])
})
