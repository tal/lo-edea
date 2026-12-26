// For the tests and `bun run shots` only: stands in for Orca and the worker, and for the user's hands. Runs in Node and
// in a browser, so it imports neither.
import type { PluginBridgeApi, PluginRequestInput, PluginRequestOptions, PluginRequestOutput, PluginRequests } from 'orca'
import type { PanelOrca } from './panel.ts'

type Name = keyof PluginRequests
export type Requests = { [K in Name]?: (input: PluginRequestInput<K>) => PluginRequestOutput<K> | Promise<PluginRequestOutput<K>> }
/** What the panel can hear: from Orca, and from the worker. */
type Heard = 'workspace.changed' | 'ideas.changed'

/** `readContext` says which workspace has the focus, as Orca itself does. */
export function fakeOrca(requests: Requests, readContext: () => { workspaceId?: string } | null | Promise<never> = () => null) {
  const calls: { name: string; input: unknown; options: PluginRequestOptions }[] = []
  const listeners = new Map<string, Set<(payload: unknown) => unknown>>()
  let open = 0

  const on = (event: string, listener: (payload: never) => unknown) => {
    const all = listeners.get(event) ?? new Set()
    listeners.set(event, all.add(listener as (payload: unknown) => unknown))
    return { dispose: () => void all.delete(listener as (payload: unknown) => unknown) }
  }
  async function request(name: string, input?: unknown, options: PluginRequestOptions = {}): Promise<unknown> {
    calls.push({ name, input, options })
    const answer = (requests as Record<string, ((input: unknown) => unknown) | undefined>)[name]
    open++
    try {
      // As in Orca, no answer comes at once, and it is a copy.
      await null
      if (!answer) throw new Error(`the worker has no handler for ${name}`)
      return structuredClone(await answer(structuredClone(input)))
    } finally {
      open--
    }
  }
  const host = {
    async call(method: string): Promise<unknown> {
      if (method !== 'workspace.readContext') throw new Error(`the panel has no use for ${method}`)
      await null
      return readContext()
    }
  }
  const orca: PanelOrca = { host: host as unknown as PanelOrca['host'], locale: 'en-US', on: on as PanelOrca['on'], plugin: { on, request } as unknown as PluginBridgeApi }

  return {
    orca,
    /** The inputs of every request with this name, in order. */
    callsOf: (name: Name): unknown[] => calls.filter((call) => call.name === name).map(({ input }) => input),
    /** How long the panel would wait for each of those; `undefined` is Orca's own 30 s. */
    limitsOf: (name: Name): (number | undefined)[] => calls.filter((call) => call.name === name).map(({ options }) => options.timeoutMs),
    hear(event: Heard, payload: unknown = {}): void {
      for (const listener of listeners.get(event) ?? []) listener(payload)
    },
    listening: (): number => [...listeners.values()].reduce((sum, { size }) => sum + size, 0),
    /** Waits until every request is answered and the panel has drawn the answers. */
    async settled(): Promise<void> {
      const deadline = Date.now() + 5_000
      for (let quiet = 0; quiet < 2; quiet = open === 0 ? quiet + 1 : 0) {
        if (Date.now() > deadline) throw new Error('a request is still open')
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
  }
}
export type FakeOrca = ReturnType<typeof fakeOrca>

/** Does what a person can do with the panel in `root`, and refuses what they cannot, such as pressing a button that is off. */
export function handsOn(root: HTMLElement) {
  const { MouseEvent, KeyboardEvent, Event } = root.ownerDocument.defaultView!
  const all = (selector: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(selector)]
  const nameOf = (element: HTMLElement): string => element.getAttribute('aria-label') ?? element.textContent ?? ''

  function named(selector: string, name: string): HTMLElement {
    const found = all(selector).find((element) => nameOf(element) === name)
    if (!found) throw new Error(`no ${selector} called "${name}"`)
    return found
  }
  function mouse(target: HTMLElement, type: string, detail: number): void {
    if (target.hasAttribute('disabled') || target.hasAttribute('aria-disabled')) throw new Error(`"${nameOf(target)}" is off`)
    const { left, top } = target.getBoundingClientRect()
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail, clientX: left + 40, clientY: top + 20 }))
  }
  const row = (index: number): HTMLElement => {
    const found = all('button.row')[index]
    if (!found) throw new Error(`no idea ${index}`)
    return found
  }
  const field = (name: string): HTMLInputElement => named('input', name) as HTMLInputElement

  return {
    all,
    row,
    field,
    press: (name: string): void => mouse(named('#panel button:not(.row):not(.filter)', name), 'click', 1),
    filter: (name: string): void => mouse(named('.filter', name), 'click', 1),
    pressRow: (index: number): void => mouse(row(index), 'click', 1),
    /** With Enter or Space, for which a browser sends a click that counts no clicks. */
    pressRowByKey: (index: number): void => mouse(row(index), 'click', 0),
    doublePressRow(index: number): void {
      mouse(row(index), 'click', 1)
      mouse(row(index), 'click', 2)
      mouse(row(index), 'dblclick', 2)
    },
    rightPress: (target: HTMLElement): void => mouse(target, 'contextmenu', 0),
    /** To the element that has the focus. */
    key(key: string, more: KeyboardEventInit = {}): void {
      root.ownerDocument.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }))
    },
    /** Letter by letter, in place of what the field held. */
    type(name: string, text: string): void {
      const target = field(name)
      target.focus()
      const steps = text === '' ? [''] : [...text].map((_, index, letters) => letters.slice(0, index + 1).join(''))
      for (const step of steps) {
        field(name).value = step
        field(name).dispatchEvent(new Event('input', { bubbles: true }))
      }
    }
  }
}
export type Hands = ReturnType<typeof handsOn>
