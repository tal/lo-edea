// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  EmptyState,
  Heading,
  IconButton,
  Input,
  List,
  ListItem,
  on,
  plugin,
  Progress,
  read,
  RelativeTime,
  Row,
  set,
  Spinner,
  Stack,
  Text,
  Toolbar,
  update,
  type IconName,
  type OrcaNode,
  type PanelContext,
  type Tone
} from 'orca'
import { slugOf, type DoneIdea, type Idea, type IdeasView, type IdeaState, type ListedIdea } from './protocol'

/**
 * Orca stops a worker after 5 idle minutes, and its file watcher with it. Asking again while the
 * panel is open keeps the worker alive, and catches anything the watcher missed.
 */
const REFRESH_MS = 60_000

const view = atom<IdeasView | { status: 'loading' }>({ status: 'loading' })
/** `until` a refresh that works, or until the user presses an idea or Refresh: a refresh can follow at once, unasked. */
const problem = atom<{ text: string; until: 'refresh' | 'press' } | null>(null)
const report = (text: string, until: 'refresh' | 'press' = 'refresh'): void => set(problem, { text, until })
/** Keyed, so a half-typed idea survives a reload. */
const draft = atom('draft', '')

/** An idea on its way to the worker, which can take 20 s to pick a name and only then writes the file. */
type NewIdea = { id: string; workspaceId: string; text: string }
/** Newest first. */
const saving = atom<NewIdea[]>([])

/** The one idea showing its buttons, named by `ideaKey`. */
const expanded = atom<{ key: string; step: 'actions' | 'confirm-delete' } | null>(null)
const acting = atom<'idle' | 'working'>('idle')

/** File names repeat between workspaces, and between active and done ideas. */
const ideaKey = (workspaceId: string, idea: Idea, folder: 'active' | 'done' = 'active'): string =>
  `${workspaceId}/${folder}/${idea.file}`

/** What can be shown or hidden, each apart from the others. */
type Kind = IdeaState | 'done'
/** `days` is how long ago a done idea may have been finished. */
type Filter = { shown: Kind[]; days: number }
const DEFAULT_FILTER: Filter = { shown: ['normal', 'building', 'ready'], days: 7 }
const DAY_MS = 24 * 60 * 60 * 1000

/** By workspace id. Not `persist: 'workspace'`, because the panel stays open when another workspace gets the focus. */
const filters = atom<Record<string, Filter>>('filters', {}, {
  persist: 'plugin',
  version: 2,
  // The first version, one choice at a time, was only in use for an hour.
  migrate: () => ({})
})
const filterOf = (workspaceId: string): Filter => read(filters)[workspaceId] ?? DEFAULT_FILTER
const setFilter = (workspaceId: string, change: Partial<Filter>): void =>
  update(filters, (all) => ({ ...all, [workspaceId]: { ...filterOf(workspaceId), ...change } }))

/** What the days field holds, which need not be a number; null when that is the filter's own `days`. */
const typedDays = atom<{ workspaceId: string; text: string } | null>(null)

/** Null for anything but a whole number from 1. */
function parseDays(text: string): number | null {
  const days = /^\d+$/.test(text.trim()) ? Number(text) : 0
  return days >= 1 ? days : null
}

const doneIn = (ideas: DoneIdea[], { shown, days }: Filter): DoneIdea[] =>
  shown.includes('done') ? ideas.filter(({ doneAt }) => Date.now() - doneAt <= days * DAY_MS) : []

const MAX_NEW_TITLE = 80
const shorten = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > MAX_NEW_TITLE ? `${line.slice(0, MAX_NEW_TITLE - 1).trimEnd()}…` : line
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

let requests = 0
let latest = Promise.resolve()

/** Resolves once the panel shows an answer that is at least as new as this call. */
function refresh(): Promise<void> {
  latest = askForIdeas(++requests)
  return latest
}

async function askForIdeas(request: number): Promise<void> {
  try {
    const answer = await plugin.request('ideas.list')
    // A newer request is on its way, maybe for another workspace.
    if (request !== requests) return latest
    set(view, answer)
    update(problem, (now) => (now?.until === 'press' ? now : null))
  } catch (error) {
    if (request !== requests) return latest
    report(messageOf(error))
  }
}

async function open(workspaceId: string, idea: Idea, folder: 'active' | 'done' = 'active'): Promise<void> {
  try {
    await plugin.request('ideas.open', { workspaceId, file: idea.file, folder })
    set(problem, null)
  } catch (error) {
    report(`Could not open ${idea.file}: ${messageOf(error)}`)
  }
}

async function add(workspaceId: string): Promise<void> {
  const text = read(draft)
  if (!text.trim()) return
  const id = `${Date.now()}-${Math.random()}`
  update(saving, (ideas) => [{ id, workspaceId, text }, ...ideas])
  // Otherwise the new idea would seem to get lost.
  const { shown } = filterOf(workspaceId)
  if (!shown.includes('normal')) setFilter(workspaceId, { shown: [...shown, 'normal'] })
  // Cleared first: in this plugin's own folder the new file makes Orca reload the panel mid-save.
  set(draft, '')
  try {
    await plugin.request('ideas.add', { workspaceId, text, id })
    await refresh()
  } catch (error) {
    // Back in the field, to try again, before anything typed since.
    update(draft, (typed) => [text, typed].filter(Boolean).join(' '))
    report(`Could not save the idea: ${messageOf(error)}`)
  } finally {
    update(saving, (ideas) => ideas.filter((idea) => idea.id !== id))
  }
}

async function act(
  action: 'refine' | 'send' | 'finish' | 'archive' | 'delete',
  workspaceId: string,
  idea: Idea
): Promise<void> {
  if (read(acting) === 'working') return
  set(acting, 'working')
  try {
    await plugin.request(`ideas.${action}`, { workspaceId, file: idea.file })
    set(problem, null)
    set(expanded, null)
    await refresh()
  } catch (error) {
    report(`Could not ${action} ${idea.file}: ${messageOf(error)}`)
  } finally {
    set(acting, 'idle')
  }
}

/** Not an atom, as nothing on screen depends on it. */
let going: 'idle' | 'working' = 'idle'

/** To the pane of the agent that is building this idea, which can be in another workspace. */
async function goToAgent(workspaceId: string, idea: Idea): Promise<void> {
  // Of two requests at once, Orca would report the first as failed.
  if (going === 'working') return
  going = 'working'
  try {
    await plugin.request('ideas.showAgent', { workspaceId, file: idea.file })
    set(problem, null)
  } catch (error) {
    report(`Could not go to the agent working on ${idea.file}: ${messageOf(error)}`, 'press')
    // The agent may have ended, and then the idea is normal again.
    await refresh()
  } finally {
    going = 'idle'
  }
}

/** Runs once before the first render; what it pushes to `subscriptions` ends with the panel. */
export function setup(ctx: PanelContext): () => void {
  ctx.subscriptions.push(
    on('workspace.changed', () => {
      set(problem, null)
      void refresh()
    }),
    plugin.on('ideas.changed', () => void refresh())
  )
  void refresh()
  const timer = setInterval(() => void refresh(), REFRESH_MS)
  return () => clearInterval(timer)
}

function NewIdeaField({ workspaceId }: { workspaceId: string }) {
  const text = read(draft)
  return (
    <Row gap="xs">
      <Box grow>
        <Input
          label="New idea"
          labelHidden
          placeholder="New idea…"
          maxLength={2000}
          value={text}
          onChange={(value) => set(draft, value)}
          onSubmit={() => add(workspaceId)}
        />
      </Box>
      <IconButton
        icon="add"
        label="Add idea"
        disabled={!text.trim()}
        onPress={() => add(workspaceId)}
      />
    </Row>
  )
}

function FilterField({ workspaceId }: { workspaceId: string }) {
  const { shown } = filterOf(workspaceId)
  const toggle = (kind: Kind): void => {
    if (kind === 'done') set(typedDays, null)
    setFilter(workspaceId, { shown: shown.includes(kind) ? shown.filter((one) => one !== kind) : [...shown, kind] })
  }
  return (
    <Stack gap="xs">
      <Toolbar label="Show" gap="xs">
        {KINDS.map(({ kind, label, tone }) => (
          <Button
            key={kind}
            size="sm"
            variant={shown.includes(kind) ? 'solid' : 'outline'}
            tone={tone}
            tooltip={`${shown.includes(kind) ? 'Hide' : 'Show'} ${kind} ideas`}
            onPress={() => toggle(kind)}
          >
            {label}
          </Button>
        ))}
      </Toolbar>
      {shown.includes('done') ? <DaysField workspaceId={workspaceId} /> : null}
    </Stack>
  )
}

function DaysField({ workspaceId }: { workspaceId: string }) {
  const typed = read(typedDays)
  const text = typed?.workspaceId === workspaceId ? typed.text : String(filterOf(workspaceId).days)
  return (
    <Row gap="xs">
      <Text size="sm">Done in the last</Text>
      <Box width={56} shrink={false}>
        <Input
          label="Days"
          labelHidden
          maxLength={5}
          value={text}
          invalid={parseDays(text) === null}
          onChange={(value) => {
            set(typedDays, { workspaceId, text: value })
            const days = parseDays(value)
            if (days !== null) setFilter(workspaceId, { days })
          }}
        />
      </Box>
      <Text size="sm">days</Text>
    </Row>
  )
}

type IdeaProps = { workspaceId: string; idea: ListedIdea }

function IdeaActions({ workspaceId, idea }: IdeaProps) {
  const naming = idea.naming === 'running'
  const working = naming || read(acting) === 'working'
  return (
    <Row gap="xs" align="start">
      <Box direction="row" gap="xs" wrap grow minWidth={0}>
        {idea.state === 'ready' ? (
          <Button
            size="sm"
            variant="solid"
            icon="check"
            tooltip="You checked it and it is good: move it to docs/ideas/done/"
            disabled={working}
            onPress={() => act('finish', workspaceId, idea)}
          >
            Done
          </Button>
        ) : null}
        <Button size="sm" variant="outline" icon="edit" disabled={naming} onPress={() => open(workspaceId, idea)}>
          Edit
        </Button>
        <Button
          size="sm"
          variant="outline"
          icon="search"
          tooltip="Start a new Claude that searches the code and asks what you meant"
          disabled={working}
          onPress={() => act('refine', workspaceId, idea)}
        >
          Refine
        </Button>
        <Button
          size="sm"
          variant="outline"
          icon="agent"
          tooltip="Start a new Claude that plans this idea with you, then builds it"
          disabled={working}
          onPress={() => act('send', workspaceId, idea)}
        >
          Send to agent
        </Button>
      </Box>
      <Box direction="row" gap="xs" shrink={false}>
        {idea.state === 'building' ? (
          <IconButton
            size="sm"
            variant="outline"
            icon="collapse"
            label="Collapse"
            onPress={() => {
              set(problem, null)
              set(expanded, null)
            }}
          />
        ) : null}
        <IconButton
          size="sm"
          variant="outline"
          icon="package"
          label="Archive"
          disabled={working}
          onPress={() => act('archive', workspaceId, idea)}
        />
        <IconButton
          size="sm"
          variant="outline"
          tone="danger"
          icon="delete"
          label="Delete"
          disabled={working}
          onPress={() => set(expanded, { key: ideaKey(workspaceId, idea), step: 'confirm-delete' })}
        />
      </Box>
    </Row>
  )
}

function ConfirmDelete({ workspaceId, idea }: IdeaProps) {
  const working = idea.naming === 'running' || read(acting) === 'working'
  return (
    <Row gap="xs" justify="between" wrap>
      <Text size="sm">Move this idea to the Trash?</Text>
      <Row gap="xs">
        <Button
          size="sm"
          variant="outline"
          disabled={working}
          onPress={() => set(expanded, { key: ideaKey(workspaceId, idea), step: 'actions' })}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          variant="solid"
          tone="danger"
          disabled={working}
          onPress={() => act('delete', workspaceId, idea)}
        >
          Delete
        </Button>
      </Row>
    </Row>
  )
}

/** Beside the list, because an item that can be pressed cannot hold anything else. */
function WithNamingBar({ title, children }: { title: string; children: OrcaNode }) {
  return (
    <Row gap="sm">
      <Box grow minWidth={0}>
        {children}
      </Box>
      <Box width={56} shrink={false}>
        <Progress label={`Picking a name and emojis for ${title}`} labelHidden />
      </Box>
    </Row>
  )
}

/** Has no buttons yet, as there is no file for them to act on. */
function SavingRow({ text }: { text: string }) {
  const title = shorten(text)
  return (
    <WithNamingBar title={title}>
      <List>
        <ListItem icon="lightbulb" title={title} />
      </List>
    </WithNamingBar>
  )
}

/** A list item's icon has no color of its own, so that goes on the border. Orca draws `success` too faint to notice. */
const LOOKS: Record<IdeaState, { icon: IconName; border: Tone | null }> = {
  normal: { icon: 'lightbulb', border: null },
  building: { icon: 'hammer', border: 'warning' },
  ready: { icon: 'check', border: 'accent' }
}
const STATES: readonly IdeaState[] = ['normal', 'building', 'ready']

/** The filter's buttons, in the colors of the bar. */
const KINDS: readonly { kind: Kind; label: string; tone: Tone }[] = [
  { kind: 'normal', label: 'Normal', tone: 'neutral' },
  { kind: 'building', label: 'Building', tone: 'warning' },
  { kind: 'ready', label: 'Ready', tone: 'accent' },
  { kind: 'done', label: 'Done', tone: 'success' }
]

/**
 * A solid block of color. Orca fills a box with only a faint tint but draws borders in the full color, so this is made
 * of boxes that are nothing but border.
 */
function ColorBlock({ tone }: { tone: Tone }) {
  return (
    <Box>
      {[0, 1, 2, 3, 4].map((line) => (
        <Box key={line} height={2} border={tone} />
      ))}
    </Box>
  )
}

/** One bar over the full width, with a chunk per state that is as wide as its share of the ideas and says how many. */
function StateBar({ ideas, newIdeas }: { ideas: ListedIdea[]; newIdeas: NewIdea[] }) {
  // An idea still being saved is in the list too, and nobody has started on it.
  const states: IdeaState[] = [...newIdeas.map(() => 'normal' as const), ...ideas.map(({ state }) => state)]
  const chunks = STATES.map((state) => ({ state, count: states.filter((one) => one === state).length })).filter(
    ({ count }) => count > 0
  )
  return (
    <Box direction="row" gap="xs">
      {chunks.map(({ state, count }, index) => (
        <Box
          key={state}
          // Orca takes whole percents only, so the last chunk also gets what rounding leaves over.
          width={`${Math.round((100 * count) / states.length)}%`}
          grow={index === chunks.length - 1}
          minWidth={24}
        >
          <ColorBlock tone={LOOKS[state].border ?? 'neutral'} />
          <Box align="center">
            <Text size="xs" weight="semibold" tone={LOOKS[state].border ?? 'neutral'}>
              {String(count)}
            </Text>
          </Box>
        </Box>
      ))}
    </Box>
  )
}

const titleOf = (idea: Idea): string => `${[idea.emoji, slugOf(idea.file)].filter(Boolean).join(' ')}: ${idea.title}`

/**
 * Pressing an idea grows it into a card with its buttons inside. Pressing again shrinks it, or goes to the agent that
 * is building it; such an idea has a button to shrink it.
 */
function IdeaRow({ workspaceId, idea }: IdeaProps) {
  const key = ideaKey(workspaceId, idea)
  const now = read(expanded)
  const step = now?.key === key ? now.step : 'collapsed'
  const look = LOOKS[idea.state]
  const press = (): void | Promise<void> => {
    if (step !== 'collapsed' && idea.state === 'building') return goToAgent(workspaceId, idea)
    set(problem, null)
    set(expanded, step === 'collapsed' ? { key, step: 'actions' } : null)
  }
  const item = (
    <List>
      <ListItem
        icon={look.icon}
        title={titleOf(idea)}
        description={idea.summary}
        onPress={press}
      />
    </List>
  )
  return (
    <Box border={look.border ?? step !== 'collapsed'} radius="md" background={step === 'collapsed' ? 'none' : 'card'}>
      {idea.naming === 'running' ? <WithNamingBar title={idea.title}>{item}</WithNamingBar> : item}
      {step === 'collapsed' ? null : (
        <Box padding="sm">
          {step === 'actions' ? (
            <IdeaActions workspaceId={workspaceId} idea={idea} />
          ) : (
            <ConfirmDelete workspaceId={workspaceId} idea={idea} />
          )}
        </Box>
      )}
    </Box>
  )
}

/** Only for looking back, so the one thing to do with it is open its file. */
function DoneRow({ workspaceId, idea }: { workspaceId: string; idea: DoneIdea }) {
  const key = ideaKey(workspaceId, idea, 'done')
  const step = read(expanded)?.key === key ? 'actions' : 'collapsed'
  return (
    <Box border={step !== 'collapsed'} radius="md" background={step === 'collapsed' ? 'none' : 'card'}>
      <Row gap="sm">
        <Box grow minWidth={0}>
          <List>
            <ListItem
              icon="check"
              title={titleOf(idea)}
              description={idea.summary}
              onPress={() => {
                set(problem, null)
                set(expanded, step === 'collapsed' ? { key, step: 'actions' } : null)
              }}
            />
          </List>
        </Box>
        <Box shrink={false} paddingX="xs">
          <Text size="xs" muted>
            <RelativeTime at={idea.doneAt} />
          </Text>
        </Box>
      </Row>
      {step === 'collapsed' ? null : (
        <Box padding="sm" align="start">
          <Button size="sm" variant="outline" icon="edit" onPress={() => open(workspaceId, idea, 'done')}>
            Edit
          </Button>
        </Box>
      )}
    </Box>
  )
}

/** New ideas in this workspace, up to the moment the list has their file. */
function savingIn(now: IdeasView): NewIdea[] {
  if (now.status !== 'ready' && now.status !== 'missing-folder') return []
  const listed = now.status === 'ready' ? now.added.map(({ id }) => id) : []
  return read(saving).filter(({ id, workspaceId }) => workspaceId === now.workspaceId && !listed.includes(id))
}

type Lists = { ideas: ListedIdea[]; newIdeas: NewIdea[]; done: DoneIdea[] }

/** What is left of the lists after the workspace's filter. */
function shownIn(workspaceId: string, { ideas, newIdeas, done }: Lists): Lists {
  const filter = filterOf(workspaceId)
  return {
    ideas: ideas.filter(({ state }) => filter.shown.includes(state)),
    newIdeas: filter.shown.includes('normal') ? newIdeas : [],
    done: doneIn(done, filter)
  }
}

const countOf = ({ ideas, newIdeas, done }: Lists): number => ideas.length + newIdeas.length + done.length

function NothingShown({ workspaceId }: { workspaceId: string }) {
  const { shown, days } = filterOf(workspaceId)
  if (shown.length === 0) return <EmptyState icon="filter" title="Every filter is off" description="Turn one on above." />
  const states = STATES.filter((state) => shown.includes(state))
  if (states.length === STATES.length && !shown.includes('done')) {
    return <EmptyState icon="lightbulb" title="No ideas yet" description="Type one above, or add a .md file to docs/ideas/." />
  }
  const missing = [
    ...(states.length > 0 ? [`no ${states.join(' or ')} ideas`] : []),
    ...(shown.includes('done') ? [`nothing done in the last ${days === 1 ? 'day' : `${days} days`}`] : [])
  ].join(', and ')
  return <EmptyState icon="filter" title={`${missing[0]!.toUpperCase()}${missing.slice(1)}`} />
}

/** The bar is about all active ideas, so it also tells what the filter leaves out. */
function Ideas({ workspaceId, lists }: { workspaceId: string; lists: Lists }) {
  const shown = shownIn(workspaceId, lists)
  return (
    <Stack gap="xs">
      {lists.ideas.length + lists.newIdeas.length > 0 ? <StateBar ideas={lists.ideas} newIdeas={lists.newIdeas} /> : null}
      {countOf(shown) === 0 ? <NothingShown workspaceId={workspaceId} /> : null}
      {shown.newIdeas.map(({ id, text }) => (
        <SavingRow key={id} text={text} />
      ))}
      {shown.ideas.map((idea) => (
        <IdeaRow key={ideaKey(workspaceId, idea)} workspaceId={workspaceId} idea={idea} />
      ))}
      {shown.done.map((idea) => (
        <DoneRow key={ideaKey(workspaceId, idea, 'done')} workspaceId={workspaceId} idea={idea} />
      ))}
    </Stack>
  )
}

function Body() {
  const now = read(view)
  const newIdeas = now.status === 'loading' ? [] : savingIn(now)
  switch (now.status) {
    case 'loading':
      return <Spinner label="Looking for ideas" />
    case 'no-workspace':
      return <EmptyState icon="folder" title="No workspace" description="Focus a workspace to see its ideas." />
    case 'remote':
      return (
        <EmptyState
          icon="cloud"
          title="Remote workspace"
          description={`${now.workspace} is on another host, so its files can't be read from here.`}
        />
      )
    case 'missing-folder':
      if (newIdeas.length > 0) return <Ideas workspaceId={now.workspaceId} lists={{ ideas: [], newIdeas, done: [] }} />
      return (
        <EmptyState
          icon="lightbulb"
          title="No docs/ideas/ folder"
          description={`Add an idea and ${now.workspace} gets one.`}
        />
      )
    case 'ready':
      return <Ideas workspaceId={now.workspaceId} lists={{ ideas: now.ideas, newIdeas, done: now.done }} />
  }
}

export default function Panel() {
  const now = read(view)
  const error = read(problem)
  const count =
    now.status === 'ready'
      ? countOf(shownIn(now.workspaceId, { ideas: now.ideas, newIdeas: savingIn(now), done: now.done }))
      : 0
  return (
    <Stack gap="md">
      <Row justify="between">
        <Row gap="xs">
          <Heading>Ideas</Heading>
          {now.status === 'ready' ? <Badge tone="accent">{count}</Badge> : null}
        </Row>
        <IconButton
          icon="refresh"
          label="Refresh"
          onPress={() => {
            set(problem, null)
            return refresh()
          }}
        />
      </Row>
      {now.status === 'ready' || now.status === 'missing-folder' ? (
        <NewIdeaField workspaceId={now.workspaceId} />
      ) : null}
      {now.status === 'ready' ? <FilterField workspaceId={now.workspaceId} /> : null}
      {error ? (
        <Callout tone="danger" title="Something went wrong">
          <Text>{error.text}</Text>
        </Callout>
      ) : null}
      {error && now.status === 'loading' ? null : <Body />}
    </Stack>
  )
}
