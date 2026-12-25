import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { editInPlace, logEvent, readSteady, startOf, withEntry } from './history'
import { eventsOf, readHistory, splitHistory } from './test-history'

const at = new Date(2026, 11, 25, 9, 44, 7)
const ENTRY = /\{ at: 2026-12-25T09:44:07[+-]\d\d:\d\d, event: ready, note: "ok" \}/
const ready = { event: 'ready', at, note: 'ok' } as const

let folder = ''
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'lo-edea-'))
})
afterEach(() => rm(folder, { recursive: true, force: true }))

test('adds an entry to any front matter and leaves the rest as it is', () => {
  const E = '<entry>'
  for (const [before, after] of [
    ['# Sonar\n', `---\nhistory:\n  - ${E}\n---\n# Sonar\n`],
    ['# Sonar\r\nPing\r\n', `---\r\nhistory:\r\n  - ${E}\r\n---\r\n# Sonar\r\nPing\r\n`],
    ['\uFEFFText', `\uFEFF---\nhistory:\n  - ${E}\n---\nText`],
    ['', `---\nhistory:\n  - ${E}\n---\n`],
    ['---\n---\n# Sonar\n---\n', `---\nhistory:\n  - ${E}\n---\n# Sonar\n---\n`],
    ['---\ntag: x\n---', `---\ntag: x\nhistory:\n  - ${E}\n---`],
    ['---\ntags:\n- a\n# mine\n---\nText', `---\ntags:\n- a\n# mine\nhistory:\n  - ${E}\n---\nText`],
    ['---\nhistory:\n  - { event: a }\n\ntag: x\n---\nText', `---\nhistory:\n  - { event: a }\n  - ${E}\n\ntag: x\n---\nText`],
    ['---\nhistory:\n- event: a\n  note: b\ntag: x\n---\n', `---\nhistory:\n- event: a\n  note: b\n- ${E}\ntag: x\n---\n`],
    ['---\nhistory:\n---\nText', `---\nhistory:\n  - ${E}\n---\nText`],
    // Not front matter, as nothing closes it.
    ['---\n\nText\n', `---\nhistory:\n  - ${E}\n---\n---\n\nText\n`]
  ] as const) {
    const result = withEntry(before, ready)
    assert.match(result, ENTRY)
    assert.equal(result.replace(ENTRY, E), after)
    // What the panel reads starts at the same place as before.
    assert.equal(result.slice(startOf(result)), before.slice(startOf(before)))
  }
})

test('leaves front matter alone that it cannot add to', async () => {
  const path = join(folder, 'sonar.md')
  for (const front of ['history: []', 'history: gone', 'history:\n  event: a', 'history:\n    - a\n  - b', 'Just some text', '- a']) {
    const content = `---\n${front}\n---\n# Sonar\n`
    assert.throws(() => withEntry(content, ready), /its (front matter|`history:`) is not/)
    await writeFile(path, content)
    const lines: string[] = []
    await logEvent(path, ready, (line) => lines.push(line))
    assert.match(lines.join(), /^ready is not in the history: its/)
    assert.equal(await readFile(path, 'utf8'), content)
  }
})

test('any note stays one line of valid YAML', () => {
  for (const note of ['a: b # c', '"quoted" \\ {x}, [y]', "it's --- fine", '🌧️ déjà vu', '- yes', 'null']) {
    const content = withEntry(withEntry('# Sonar\n', { event: 'building', note }), { event: 'ready', note: 'after' })
    assert.deepEqual(eventsOf(splitHistory(content).history), [{ event: 'building', note }, { event: 'ready', note: 'after' }])
  }
  const [entry] = splitHistory(withEntry('', { event: 'ready', note: ' two\n---\nlines\u2028\u0007 ' })).history
  assert.equal(entry?.note, 'two --- lines')
})

test('an older idea starts with when it was captured, if its file says so', () => {
  const footer = '_Captured December 24, 2026 at 9:06 PM via Sort Of (web)._'
  const { history, rest } = splitHistory(withEntry(`# Sonar\n\nPing\n\n${footer}\n`, ready))
  assert.deepEqual(eventsOf(history), [{ event: 'captured', via: 'Sort Of (web)' }, { event: 'ready', note: 'ok' }])
  assert.equal(new Date(history[0]!.at).getTime(), new Date(2026, 11, 24, 21, 6).getTime())
  assert.equal(new Date(history[1]!.at).getTime(), at.getTime())
  assert.equal(rest, `# Sonar\n\nPing\n\n${footer}\n`)

  // Only once, and only when the time can be read.
  const again = withEntry(withEntry(`# Sonar\n\n${footer}\n`, ready), ready)
  assert.equal(splitHistory(again).history.length, 3)
  assert.equal(splitHistory(withEntry('# Sonar\n\n_Captured today via Sort Of._\n', ready)).history.length, 1)
})

test('keeps the modified time, says when a file cannot take an entry, and does not bring one back', async () => {
  const path = join(folder, 'sonar.md')
  await writeFile(path, '# Sonar\n')
  await utimes(path, 1_000, 1_000)
  const lines: string[] = []
  await logEvent(path, ready, (line) => lines.push(line))
  assert.equal((await stat(path)).mtimeMs, 1_000_000)
  assert.equal((await readHistory(path)).rest, '# Sonar\n')
  await logEvent(join(folder, 'gone.md'), ready, (line) => lines.push(line))
  await assert.rejects(stat(join(folder, 'gone.md')), /ENOENT/)
  assert.equal(lines.length, 0)

  const bytes = Buffer.from([0x23, 0x20, 0xe9])
  await writeFile(path, bytes)
  await logEvent(path, ready, (line) => lines.push(line))
  assert.deepEqual(lines, ['ready is not in the history: it is not UTF-8 text'])
  assert.deepEqual(await readFile(path), bytes)
})

test('entries written at once by several processes all survive', async () => {
  const path = join(folder, 'sonar.md')
  await writeFile(path, '# Sonar\n')
  const module = new URL('./history.ts', import.meta.url).href
  const script = `const { logEvent } = await import(${JSON.stringify(module)})
    await Promise.all(Array.from({ length: 25 }, (_, i) =>
      logEvent(${JSON.stringify(path)}, { event: 'building', note: process.argv[1] + '-' + i + 'x'.repeat(i) }, console.error)))`
  const writers = ['a', 'b', 'c', 'd'].map((name) =>
    spawn('node', ['--input-type=module', '-e', script, name], { stdio: ['ignore', 'ignore', 'inherit'] })
  )
  await Promise.all(writers.map((writer) => once(writer, 'close')))
  const { history, rest } = await readHistory(path)
  assert.equal(new Set(history.map(({ note }) => note)).size, 100)
  assert.equal(rest, '# Sonar\n')
})

test('many edits and reads of one file at once all get through, and no read sees half an edit', async () => {
  const path = join(folder, 'sonar.md')
  await writeFile(path, 'end')
  const edits = Array.from({ length: 50 }, () => editInPlace(path, (content) => `${'x'.repeat(1_000)}${content}`))
  const reads = Array.from({ length: 200 }, async (_, index) => {
    await sleep(index / 5)
    return (await readSteady(path)).content
  })
  for (const content of await Promise.all(reads)) assert.match(content, /^(?:x{1000})*end$/)
  await Promise.all(edits)
  assert.equal((await readSteady(path)).content, `${'x'.repeat(50_000)}end`)
})
