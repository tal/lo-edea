// Runs the real commands' code against stand-in programs in a temporary folder.
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { MODELS } from './models'
import { pickName } from './naming'
import { PROGRAMS_VARIABLE, runProgram } from './programs'

let folder = ''
const before = { ...process.env }
beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'lo-edea-')))
  process.env[PROGRAMS_VARIABLE] = folder
})
afterEach(async () => {
  for (const name of [PROGRAMS_VARIABLE, 'ORCA_PANE_KEY', 'CLAUDECODE']) {
    if (before[name] === undefined) delete process.env[name]
    else process.env[name] = before[name]
  }
  await rm(folder, { recursive: true, force: true })
})

async function program(name: string, script: string): Promise<void> {
  await writeFile(join(folder, name), script)
  await chmod(join(folder, name), 0o755)
}
const name = async (text: string) => (await pickName({ text }, new Set(), { models: MODELS })).slug

test('asks claude first, then codex, then neither', async () => {
  await program('codex', '#!/bin/sh\necho thinking >&2\necho from-codex\n')
  assert.equal(await name('Have sonar'), 'from-codex')
  await program('claude', '#!/bin/sh\necho from-claude\n')
  assert.equal(await name('Have sonar'), 'from-claude')
  await program('claude', '#!/bin/sh\necho not-signed-in\nexit 1\n')
  assert.equal(await name('Have sonar'), 'from-codex')
  await rm(join(folder, 'claude'))
  await rm(join(folder, 'codex'))
  assert.equal(await name('Have sonar'), 'sonar')
})

test('gives the program the idea as one argument, no input, a neutral folder and nothing of the session', async () => {
  process.env.ORCA_PANE_KEY = 'pane'
  process.env.CLAUDECODE = '1'
  // A Node script, as codex is: it only runs when its PATH leads to node.
  await program(
    'claude',
    `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require('node:fs')
const { ORCA_PANE_KEY, CLAUDECODE } = process.env
const seen = { args: process.argv.slice(2), input: readFileSync(0, 'utf8'), cwd: process.cwd(), ORCA_PANE_KEY, CLAUDECODE }
writeFileSync(${JSON.stringify(join(folder, 'seen.json'))}, JSON.stringify(seen))
console.log('from-claude')
`
  )
  const idea = '--help; $(touch pwned) `id`'
  assert.equal(await name(idea), 'from-claude')
  const { args, ...rest } = JSON.parse(await readFile(join(folder, 'seen.json'), 'utf8'))
  assert.deepEqual(rest, { input: '', cwd: await realpath(tmpdir()) })
  assert.ok(args.at(-1).endsWith(`<idea>${idea}</idea>`))
  assert.equal(args.filter((arg: string) => arg.includes('pwned')).length, 1)
})

test('a program that is stopped takes its own children with it', async () => {
  const pidFile = join(folder, 'pid')
  await program('codex', `#!/bin/sh\nsleep 30 &\necho $! > "${pidFile}.new"\nmv "${pidFile}.new" "${pidFile}"\nwait\n`)
  const unwanted = new AbortController()
  const running = runProgram('codex', [], unwanted.signal)
  running.catch(() => {})
  const until = async <T>(check: () => Promise<T | undefined>): Promise<T> => {
    for (const deadline = Date.now() + 5_000; Date.now() < deadline; await new Promise((done) => setTimeout(done, 5))) {
      const value = await check()
      if (value !== undefined) return value
    }
    throw new Error('it never happened')
  }
  const pid = Number(await until(() => readFile(pidFile, 'utf8').catch(() => undefined)))
  unwanted.abort()
  await assert.rejects(running, /was stopped/)
  await until(async () => {
    try {
      process.kill(pid, 0)
      return undefined
    } catch {
      return 'gone'
    }
  })
})

test('stops a program that prints without end', async () => {
  await program('codex', '#!/bin/sh\nyes\n')
  await assert.rejects(runProgram('codex', [], new AbortController().signal), /printed too much/)
})

test('the time limits leave room within the 30 s of a panel request', () => {
  assert.ok(MODELS.reduce((sum, { timeLimitMs }) => sum + timeLimitMs, 0) <= 20_000)
})
