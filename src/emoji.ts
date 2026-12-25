// The 2-3 emojis that end an idea's heading: finds them there, and cleans up what a model answers.

const MIN = 2
const MAX = 3

// Built from strings, because the `v` flag, which knows emojis made of several characters, is newer than the
// language version Orca's typings target.
/** Models often leave out the invisible character that makes some of these an emoji, hence the second half. */
const LOOSE = String.raw`\p{RGI_Emoji}|\p{Extended_Pictographic}`
const EACH = new RegExp(LOOSE, 'gv')
const REAL = new RegExp(String.raw`^\p{RGI_Emoji}$`, 'v')
const AT_END = new RegExp(String.raw`(?:${LOOSE}|\s)+$`, 'v')
const TITLE = new RegExp(String.raw`^(.*\S)\s+((?:\p{RGI_Emoji}\s*){${MIN},${MAX}})$`, 'v')

/** Splits an idea's emojis from its title. `emoji` is empty unless 2-3 of them, after a space, end it. */
export function splitEmoji(heading: string): { title: string; emoji: string } {
  const [, title, emoji] = TITLE.exec(heading) ?? []
  return title === undefined || emoji === undefined
    ? { title: heading, emoji: '' }
    : { title, emoji: emoji.replace(/\s+/g, '') }
}

/** Splits a model's answer into its text and up to 3 different emojis; `emoji` is empty when it gave fewer than 2. */
export function splitAnswer(answer: string): { text: string; emoji: string } {
  const end = AT_END.exec(answer)?.[0] ?? ''
  const found = (end.match(EACH) ?? []).map((one) => (REAL.test(one) ? one : `${one}\uFE0F`))
  const usable = [...new Set(found)].filter((one) => REAL.test(one)).slice(0, MAX)
  return {
    text: answer.slice(0, answer.length - end.length).trim(),
    emoji: usable.length < MIN ? '' : usable.join('')
  }
}
