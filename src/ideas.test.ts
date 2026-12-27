import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { addEmoji, addIdea, archiveIdea, finishIdea, formatIdea, parseIdea, readDoneIdeas, renameLongIdea, trashIdea } from './ideas'
import type { Naming } from './naming'
import { eventsOf, readHistory, splitHistory } from './test-history'

/** Stands in for the models; `answer` may also change the folder first, as if that happened while it was thinking. */
const naming = (answer: () => string | Promise<string>): Naming => ({
  models: [{ name: 'stand-in', timeLimitMs: 1_000, ask: async () => answer() }]
})
const plainOnly: Naming = { models: [] }

let checkout = ''
const folder = (...rest: string[]): string => join(checkout, 'docs/ideas', ...rest)
beforeEach(async () => {
  checkout = await mkdtemp(join(tmpdir(), 'lo-edea-'))
  await mkdir(folder(), { recursive: true })
})
afterEach(() => rm(checkout, { recursive: true, force: true }))

test('takes the heading and the first paragraph that adds something', () => {
  assert.deepEqual(parseIdea('a.md', '# Sonar\n\nHave sonar.\nAnd radar.\n\n_Captured today via Sort Of (web)._\n'), {
    file: 'a.md',
    title: 'Sonar',
    emoji: '',
    summary: 'Have sonar. And radar.'
  })
})

test('leaves the summary empty when the body repeats the title', () => {
  assert.equal(parseIdea('a.md', '# rain drop\n\nrain drop\n\n_Captured today via Sort Of (web)._\n').summary, '')
})

test('names an idea without a heading after its file, and skips frontmatter', () => {
  assert.deepEqual(parseIdea('have-radar.md', '---\ntag: x\n---\nJust text'), {
    file: 'have-radar.md',
    title: 'have radar',
    emoji: '',
    summary: 'Just text'
  })
})

test('writes a long idea with a shortened heading and the full text', () => {
  const text = 'word '.repeat(30).trim()
  const content = formatIdea(text, { at: new Date(2026, 11, 8, 10, 35) })
  assert.ok(content.endsWith('\n\n_Captured December 8, 2026 at 10:35 AM via Lo-Edea._\n'))
  const idea = parseIdea('a.md', content)
  assert.ok(idea.title.length <= 81 && idea.title.endsWith('word…'))
  assert.equal(idea.summary, text)
})

test('archives ideas without replacing one of the same name', async () => {
  await writeFile(folder('sonar.md'), 'first')
  assert.equal(await archiveIdea(checkout, 'sonar.md'), 'sonar.md')
  await writeFile(folder('sonar.md'), 'second')
  assert.equal(await archiveIdea(checkout, 'sonar.md'), 'sonar-2.md')
  assert.deepEqual(await readdir(folder()), ['archive'])
  for (const [file, text] of [['sonar.md', 'first'], ['sonar-2.md', 'second']] as const) {
    const { history, rest } = await readHistory(folder('archive', file))
    assert.equal(rest, text)
    assert.deepEqual(eventsOf(history), [{ event: 'archived' }])
  }
  await assert.rejects(archiveIdea(checkout, 'sonar.md'))
})

test('trashes the idea it was given, and fails when it is already gone', async () => {
  await writeFile(folder('sonar.md'), 'sonar')
  const trashed: string[] = []
  const trash = async (path: string) => {
    trashed.push(path)
  }
  await trashIdea(checkout, 'sonar.md', undefined, trash)
  await assert.rejects(trashIdea(checkout, 'gone.md', undefined, trash))
  assert.deepEqual(trashed, [folder('sonar.md')])
})

test('saves a new idea under the name the model picked, or a plain one when its answer is no good', async () => {
  assert.equal(await addIdea(checkout, 'Have sonar', naming(() => 'ping-ships')), 'ping-ships.md')
  assert.equal(await addIdea(checkout, 'Have sonar', naming(() => 'ping-ships')), 'sonar.md')
  assert.equal(await addIdea(checkout, 'Have radar', naming(() => 'a-b-c-d-e-f')), 'radar.md')
  const { history, rest } = await readHistory(folder('ping-ships.md'))
  assert.match(rest, /^# Have sonar\n\nHave sonar\n/)
  assert.deepEqual(eventsOf(history), [{ event: 'captured', via: 'Lo-Edea' }])
})

test('ideas that would get the same name end up with different words', async () => {
  assert.equal(await addIdea(checkout, 'Dark mode toggle for settings', plainOnly), 'dark-mode-toggle.md')
  assert.equal(await addIdea(checkout, 'Dark mode toggle for the panel', plainOnly), 'dark-mode-toggle-panel.md')
  assert.equal(await addIdea(checkout, 'Have sonar', plainOnly), 'sonar.md')
  assert.equal(await addIdea(checkout, 'Have sonar', plainOnly, { details: 'It should ping.' }), 'sonar-ping.md')
  assert.equal(await addIdea(checkout, 'Have sonar', plainOnly), 'sonar-2.md')
})

test('ideas saved at the same time all survive, with different words', async () => {
  const texts = ['Dark mode toggle for settings', 'Dark mode toggle for the panel', 'Dark mode toggle in menus']
  const files = await Promise.all(texts.map((text) => addIdea(checkout, text, naming(() => 'dark-mode-toggle'))))
  assert.equal(new Set(files).size, 3)
  assert.deepEqual(files.filter((file) => /\d/.test(file)), [])
  for (const [index, file] of files.entries()) {
    assert.equal(parseIdea(file, await readFile(folder(file), 'utf8')).title, texts[index])
  }
})

test('a name taken while the model was thinking is not overwritten', async () => {
  const file = await addIdea(checkout, 'Have sonar', naming(async () => {
    await writeFile(folder('ping.md'), 'someone else')
    await writeFile(folder('Sonar.md'), 'someone else')
    return 'ping'
  }))
  assert.equal(file, 'sonar-2.md')
  assert.equal(await readFile(folder('ping.md'), 'utf8'), 'someone else')
  assert.equal(await readFile(folder('Sonar.md'), 'utf8'), 'someone else')
})

test('names used only in archive/ or done/ are free', async () => {
  for (const shelf of ['archive', 'done']) {
    await mkdir(folder(shelf))
    await writeFile(folder(shelf, 'sonar.md'), 'old')
  }
  assert.equal(await addIdea(checkout, 'Have sonar', plainOnly), 'sonar.md')
})

test('renames a file with over 5 words, and changes nothing else', async () => {
  const long = 'have-slugs-that-are-unique-but-still.md'
  const content = '# Have slugs that are unique but still descriptive\r\n\r\nBody\n'
  await writeFile(folder(long), content)
  await utimes(folder(long), 1_000, 1_000)
  await writeFile(folder('slugs-unique-descriptive.md'), 'another idea')
  await writeFile(folder('one-two-three-four-five.md'), 'short enough')

  const result = await renameLongIdea(checkout, long, plainOnly)
  assert.deepEqual(result, { status: 'renamed', file: 'slugs-unique-descriptive-body.md' })
  const renamed = await readHistory(folder('slugs-unique-descriptive-body.md'))
  assert.equal(renamed.rest, content)
  assert.deepEqual(eventsOf(renamed.history), [{ event: 'renamed', from: long }])
  assert.equal((await stat(folder('slugs-unique-descriptive-body.md'))).mtimeMs, 1_000_000)
  assert.equal(await readFile(folder('slugs-unique-descriptive.md'), 'utf8'), 'another idea')

  const files = (await readdir(folder())).sort()
  assert.deepEqual(files, ['one-two-three-four-five.md', 'slugs-unique-descriptive-body.md', 'slugs-unique-descriptive.md'])
  for (const file of files) assert.deepEqual(await renameLongIdea(checkout, file, plainOnly), { status: 'kept' })
  assert.deepEqual((await readdir(folder())).sort(), files)
})

test('names a cut-off heading from its full text, and a file without a heading from its old name', async () => {
  const seen: string[] = []
  const model: Naming = {
    models: [{ name: 'stand-in', timeLimitMs: 1_000, ask: async (prompt) => (seen.push(prompt), `name-${'ab'[seen.length - 1]}`) }]
  }
  const text = `${'very '.repeat(20)}deep sonar`
  await writeFile(folder('a-b-c-d-e-f.md'), formatIdea(text))
  assert.deepEqual(await renameLongIdea(checkout, 'a-b-c-d-e-f.md', model), { status: 'renamed', file: 'name-a.md' })
  assert.ok(seen[0]?.includes(`<idea>${text}</idea>`))

  await writeFile(folder('My notes on the big radar dish.md'), 'Just text')
  const result = await renameLongIdea(checkout, 'My notes on the big radar dish.md', plainOnly)
  assert.deepEqual(result, { status: 'renamed', file: 'notes-big-radar.md' })
})

test('an idea that vanishes while it is being renamed is no error, and does not come back', async () => {
  const long = 'one-two-three-four-five-six.md'
  assert.deepEqual(await renameLongIdea(checkout, long, plainOnly), { status: 'gone' })
  await writeFile(folder(long), '# Sonar')
  const archived = renameLongIdea(checkout, long, naming(async () => {
    await archiveIdea(checkout, long)
    return 'sonar'
  }))
  assert.deepEqual(await archived, { status: 'gone' })
  assert.deepEqual(await readdir(folder()), ['archive'])
  await assert.rejects(renameLongIdea(checkout, '../one-two-three-four-five-six.md', plainOnly))
})

test('renaming or finishing the same idea at once leaves one copy', async () => {
  const long = 'one-two-three-four-five-six.md'
  // Often enough to meet both orders.
  for (let round = 0; round < 20; round++) {
    await writeFile(folder(long), '# Sonar')
    const renames = ['ping', 'pong'].map((slug) => renameLongIdea(checkout, long, naming(() => slug)))
    const finishing = finishIdea(checkout, long).then(() => 'finished', () => 'gone')
    const results = [...(await Promise.all(renames)).map(({ status }) => status), await finishing]
    assert.equal(results.filter((result) => result !== 'gone').length, 1, results.join())
    const names = [...(await readdir(folder())), ...(await readdir(folder('done')).catch(() => []))].filter((name) => name !== 'done')
    assert.equal(names.length, 1, names.join())
    await rm(folder(), { recursive: true })
    await mkdir(folder(), { recursive: true })
  }
})

test('does not bring back a checkout that was deleted while the model was thinking', async () => {
  const adding = addIdea(checkout, 'Have sonar', naming(async () => {
    await rm(checkout, { recursive: true })
    return 'ping'
  }))
  await assert.rejects(adding, /ENOENT/)
  await assert.rejects(stat(checkout), /ENOENT/)
})

test('reads the emojis that end a heading apart from the title', () => {
  const read = (content: string) => {
    const { title, emoji, summary } = parseIdea('a.md', content)
    return [title, emoji, summary]
  }
  assert.deepEqual(read('# Have sonar 🚢📡\n\nHave sonar\n'), ['Have sonar', '🚢📡', ''])
  assert.deepEqual(read('# Have sonar 🌧️💧🎨\nIt should ping.\n'), ['Have sonar', '🌧️💧🎨', 'It should ping.'])
  assert.deepEqual(read('# Have sonar 🚢'), ['Have sonar 🚢', '', ''])
})

test('saves a new idea with the emojis a model picked, but not on top of its own', async () => {
  const model = naming(() => 'ping-ships 🚢📡')
  assert.equal(await addIdea(checkout, 'Have sonar', model), 'ping-ships.md')
  const { history, rest } = await readHistory(folder('ping-ships.md'))
  assert.match(rest, /^# Have sonar 🚢📡\n\nHave sonar\n\n_Captured/)
  const captured = { event: 'captured', via: 'Lo-Edea' }
  assert.deepEqual(eventsOf(history), [captured, { event: 'emojis', emojis: '🚢📡' }])
  const own = await addIdea(checkout, 'Have radar 🛰️👀', model)
  const kept = await readHistory(folder(own))
  assert.match(kept.rest, /^# Have radar 🛰️👀\n\nHave radar 🛰️👀\n/)
  assert.deepEqual(eventsOf(kept.history), [captured])
  const long = await addIdea(checkout, 'deep '.repeat(30), naming(() => 'deep-sea 🚢📡'))
  assert.match((await readHistory(folder(long))).rest, /^# (?:deep )+deep… 🚢📡\n/)
})

test('adds emojis to the heading and the history, and changes nothing else, not even the modified time', async () => {
  for (const [before, after] of [
    ['# Sonar\n\nPing.\n', '# Sonar 🚢📡\n\nPing.\n'],
    ['# Sonar', '# Sonar 🚢📡'],
    ['---\r\ntag: x\r\n---\r\n\r\n# Sonar  \r\nPing.\r\n', '---\r\ntag: x\r\n---\r\n\r\n# Sonar 🚢📡  \r\nPing.\r\n'],
    ['Intro\n\n# Sonar 🚢\n\n# More\n', 'Intro\n\n# Sonar 🚢 🚢📡\n\n# More\n'],
    ['---\ntag: x\n---\nJust text', '---\ntag: x\n---\n# big radar 🚢📡\n\nJust text'],
    ['\uFEFFJust text', '\uFEFF# big radar 🚢📡\n\nJust text'],
    ['', '# big radar 🚢📡\n\n']
  ] as const) {
    await writeFile(folder('big-radar.md'), before)
    await utimes(folder('big-radar.md'), 1_000, 1_000)
    assert.deepEqual(await addEmoji(checkout, 'big-radar.md', naming(() => '🚢📡')), { status: 'added' })
    const { history, rest } = await readHistory(folder('big-radar.md'))
    assert.equal(rest, after)
    assert.deepEqual(eventsOf(history), [{ event: 'emojis', emojis: '🚢📡' }])
    assert.equal((await stat(folder('big-radar.md'))).mtimeMs, 1_000_000)
    const never = naming(() => assert.fail('it was asked again'))
    assert.deepEqual(await addEmoji(checkout, 'big-radar.md', never), { status: 'kept' })
  }
})

test('keeps what was typed while the model was thinking, and brings back nothing that went away', async () => {
  const during = async (change: () => Promise<unknown>) => {
    await writeFile(folder('sonar.md'), '# Sonar\n')
    return addEmoji(checkout, 'sonar.md', naming(async () => (await change(), '🚢📡')))
  }
  const edit = (content: string) => () => writeFile(folder('sonar.md'), content)
  assert.deepEqual(await during(edit('# Deep sonar\n\nNew text\n')), { status: 'added' })
  assert.equal((await readHistory(folder('sonar.md'))).rest, '# Deep sonar 🚢📡\n\nNew text\n')
  await during(edit('# Sonar 🌊🎯\n'))
  assert.equal(await readFile(folder('sonar.md'), 'utf8'), '# Sonar 🌊🎯\n')
  assert.deepEqual(await during(() => rm(folder('sonar.md'))), { status: 'gone' })
  assert.deepEqual(await readdir(folder()), [])
  await assert.rejects(addEmoji(checkout, '../sonar.md', plainOnly))
})

test('leaves a file alone that is not UTF-8, or that no model has emojis for', async () => {
  const bytes = Buffer.from([0x23, 0x20, 0x43, 0x61, 0x66, 0xe9])
  await writeFile(folder('cafe.md'), bytes)
  await assert.rejects(addEmoji(checkout, 'cafe.md', naming(() => '🚢📡')), /not UTF-8/)
  assert.deepEqual(await addEmoji(checkout, 'cafe.md', plainOnly), { status: 'unanswered' })
  assert.deepEqual(await readFile(folder('cafe.md')), bytes)
})

test('a renamed idea gets its emojis in the same go, and one without a heading keeps its old title', async () => {
  const model = naming(() => 'radar-notes 🚢📡')
  await writeFile(folder('My notes on the big radar dish.md'), 'Just text')
  const result = await renameLongIdea(checkout, 'My notes on the big radar dish.md', model)
  assert.deepEqual(result, { status: 'renamed', file: 'radar-notes.md' })
  const { history, rest } = await readHistory(folder('radar-notes.md'))
  assert.equal(rest, '# My notes on the big radar dish 🚢📡\n\nJust text')
  const renamed = { event: 'renamed', from: 'My notes on the big radar dish.md' }
  assert.deepEqual(eventsOf(history), [{ event: 'emojis', emojis: '🚢📡' }, renamed])
})

test('ideas already in done/ and archive/ get no history', async () => {
  const footer = '\n\n_Captured December 24, 2026 at 9:06 PM via Lo-Edea._\n'
  for (const shelf of ['archive', 'done']) {
    await mkdir(folder(shelf))
    await writeFile(folder(shelf, 'old.md'), `# Old${footer}`)
  }
  await writeFile(folder('sonar.md'), `# Sonar${footer}`)
  await finishIdea(checkout, 'sonar.md')
  assert.deepEqual(eventsOf((await readHistory(folder('done/sonar.md'))).history), [
    { event: 'captured', via: 'Lo-Edea' },
    { event: 'done' }
  ])
  for (const shelf of ['archive', 'done']) assert.equal(await readFile(folder(shelf, 'old.md'), 'utf8'), `# Old${footer}`)
})

test('an idea whose front matter cannot take an entry still gets its emojis, its name and its place', async () => {
  const lines: string[] = []
  const log = (line: string) => void lines.push(line)
  const long = 'one-two-three-four-five-six.md'
  await writeFile(folder(long), '---\nhistory: mine\n---\n# Sonar\n')
  const model = { ...naming(() => 'ping 🚢📡'), log }
  assert.deepEqual(await renameLongIdea(checkout, long, model), { status: 'renamed', file: 'ping.md' })
  await finishIdea(checkout, 'ping.md', log)
  assert.equal(await readFile(folder('done/ping.md'), 'utf8'), '---\nhistory: mine\n---\n# Sonar 🚢📡\n')
  assert.deepEqual(lines.map((line) => line.split(' ')[0]), ['emojis', 'renamed', 'done'])
})

test('takes when an idea was done from its history, or else from when its file was moved, and changes no file', async () => {
  assert.deepEqual(await readDoneIdeas(checkout), [])
  await mkdir(folder('done'))
  const at = '2026-12-20T10:00:00-05:00'
  const files = {
    // The last one counts, and a note is only a note.
    'logged.md': `---\nhistory:\n  - { at: 2026-12-01T10:00:00-05:00, event: done }\n  - { at: ${at}, event: done }\n  - { at: 2026-12-21T10:00:00-05:00, event: building, note: "- { at: 2026-12-22T10:00:00-05:00, event: done }" }\n---\n# Logged\n`,
    'older-idea-with-a-very-long-file-name.md': '# Older\n',
    'broken.md': '---\nhistory:\n  - { at: yesterday, event: done }\n---\n# Broken\n'
  }
  for (const [file, content] of Object.entries(files)) await writeFile(folder('done', file), content)
  await utimes(folder('done', 'older-idea-with-a-very-long-file-name.md'), 1, 1)
  const before = await Promise.all(Object.keys(files).map((file) => stat(folder('done', file))))

  const done = await readDoneIdeas(checkout)
  const doneAt = (file: string) => done.find((idea) => idea.file === file)?.doneAt
  assert.equal(doneAt('logged.md'), Date.parse(at))
  assert.equal(doneAt('older-idea-with-a-very-long-file-name.md'), before[1]!.ctimeMs)
  assert.equal(doneAt('broken.md'), before[2]!.ctimeMs)
  assert.equal(done.at(-1)?.file, 'logged.md')

  const after = await Promise.all(Object.keys(files).map((file) => stat(folder('done', file))))
  assert.deepEqual(after.map(({ ctimeMs }) => ctimeMs), before.map(({ ctimeMs }) => ctimeMs))
  assert.deepEqual((await readdir(folder('done'))).sort(), Object.keys(files).sort())
})

test('reads back when it finished an idea itself', async () => {
  await writeFile(folder('sonar.md'), '# Sonar\n')
  await finishIdea(checkout, 'sonar.md')
  const [idea] = await readDoneIdeas(checkout)
  assert.equal(idea?.doneAt, Date.parse((await readHistory(folder('done/sonar.md'))).history.at(-1)!.at))
  assert.ok(Date.now() - idea!.doneAt < 60_000)
})
