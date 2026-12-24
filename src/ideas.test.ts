import { assert, test } from 'orca/testing'
import { formatIdea, parseIdea } from './ideas'

test('takes the heading and the first paragraph that adds something', () => {
  assert.deepEqual(parseIdea('a.md', '# Sonar\n\nHave sonar.\nAnd radar.\n\n_Captured today via Sort Of (web)._\n'), {
    file: 'a.md',
    title: 'Sonar',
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
