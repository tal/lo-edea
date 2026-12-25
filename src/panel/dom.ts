// Draws descriptions of elements into the page, changing only what differs, so focus, the cursor and
// half-typed text stay where they are. Text only ever becomes text nodes and attribute values: there
// is no way in for HTML, which is what keeps idea files from running as such.

type Handlers = { [Type in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[Type]) => void }
export type Props = {
  /** Tells siblings apart when their order changes. Without one, an element goes by its place. */
  key?: string
  on?: Handlers
  /** Attributes. A null one is left out. `value` is what a field holds. */
  [attribute: string]: string | null | undefined | Handlers
}
export type VNode = { tag: string; props: Props; children: Child[] }
export type Child = VNode | string | null

export const h = (tag: string, props: Props = {}, ...children: Child[]): VNode => ({ tag, props, children })

const SVG = 'http://www.w3.org/2000/svg'

/** What an element was last drawn from. */
type Drawn = { id: string; on: Handlers; listening: Set<string>; attributes: string[] }
const drawn = new WeakMap<Node, Drawn>()

const idOf = (child: VNode | string, index: number): string =>
  typeof child === 'string' ? `text ${index}` : `${child.tag} ${child.props.key === undefined ? index : `key ${child.props.key}`}`

function create(parent: Element, child: VNode | string, id: string): Element | Text {
  const { ownerDocument } = parent
  const node =
    typeof child === 'string'
      ? ownerDocument.createTextNode(child)
      : child.tag === 'svg' || parent.namespaceURI === SVG
        ? ownerDocument.createElementNS(SVG, child.tag)
        : ownerDocument.createElement(child.tag)
  drawn.set(node, { id, on: {}, listening: new Set(), attributes: [] })
  return node
}

function update(element: Element, { props, children }: VNode): void {
  const was = drawn.get(element)!
  const { key: _key, on = {}, ...attributes } = props
  was.on = on
  for (const type of Object.keys(on)) {
    if (was.listening.has(type)) continue
    was.listening.add(type)
    element.addEventListener(type, (event) => (was.on as Record<string, ((event: Event) => void) | undefined>)[type]?.(event))
  }
  const wanted = Object.entries(attributes).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  for (const name of was.attributes) {
    if (!wanted.some(([one]) => one === name)) element.removeAttribute(name)
  }
  for (const [name, value] of wanted) {
    if (name === 'value') {
      const field = element as HTMLInputElement
      // Writing the same text again would move the cursor to the end.
      if (field.value !== value) field.value = value
    } else if (element.getAttribute(name) !== value) element.setAttribute(name, value)
  }
  was.attributes = wanted.map(([name]) => name).filter((name) => name !== 'value')
  drawInto(element, children)
}

/** Where the browser can, without the element losing its focus and starting its animations over. */
function place(parent: Element, node: Element | Text, before: ChildNode | null): void {
  if (node.parentNode === parent && 'moveBefore' in parent) parent.moveBefore(node, before)
  else parent.insertBefore(node, before)
}

function drawInto(parent: Element, children: Child[]): void {
  const wanted = children.flatMap((child, index) => (child === null ? [] : [{ child, id: idOf(child, index) }]))
  const ids = new Set(wanted.map(({ id }) => id))
  const old = new Map<string, Element | Text>()
  for (const node of [...parent.childNodes]) {
    const id = drawn.get(node)?.id
    if (id !== undefined && ids.has(id)) old.set(id, node as Element | Text)
    else node.remove()
  }
  wanted.forEach(({ child, id }, index) => {
    const node = old.get(id) ?? create(parent, child, id)
    if (parent.childNodes[index] !== node) place(parent, node, parent.childNodes[index] ?? null)
    if (typeof child === 'string') {
      if (node.textContent !== child) node.textContent = child
    } else update(node as Element, child)
  })
}

/** Makes `root` hold exactly `children`. */
export function draw(root: HTMLElement, children: Child[]): void {
  const { ownerDocument } = root
  const focused = ownerDocument.activeElement
  drawInto(root, children)
  // Moving an element can take its focus away. Giving that back must not scroll to it: the user did not ask to go there.
  if (focused instanceof ownerDocument.defaultView!.HTMLElement && focused.isConnected && ownerDocument.activeElement !== focused) focused.focus({ preventScroll: true })
}
