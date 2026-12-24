// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Box,
  Callout,
  EmptyState,
  Heading,
  IconButton,
  Input,
  List,
  ListItem,
  on,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  Spinner,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import type { Idea, IdeasView } from './protocol'

/**
 * Orca stops a worker after 5 idle minutes, and its file watcher with it. Asking again while the
 * panel is open keeps the worker alive, and catches anything the watcher missed.
 */
const REFRESH_MS = 60_000

const view = atom<IdeasView | { status: 'loading' }>({ status: 'loading' })
const problem = atom<string | null>(null)
/** Keyed, so a half-typed idea survives a reload. */
const draft = atom('draft', '')
const adding = atom<'idle' | 'saving'>('idle')

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

let latest = 0
async function refresh(): Promise<void> {
  const request = ++latest
  try {
    const answer = await plugin.request('ideas.list')
    // A newer request is on its way, maybe for another workspace.
    if (request !== latest) return
    set(view, answer)
    set(problem, null)
  } catch (error) {
    if (request === latest) set(problem, messageOf(error))
  }
}

async function open(workspaceId: string, idea: Idea): Promise<void> {
  try {
    await plugin.request('ideas.open', { workspaceId, file: idea.file })
    set(problem, null)
  } catch (error) {
    set(problem, `Could not open ${idea.file}: ${messageOf(error)}`)
  }
}

async function add(workspaceId: string): Promise<void> {
  const text = read(draft)
  if (!text.trim() || read(adding) === 'saving') return
  set(adding, 'saving')
  // Cleared first: in this plugin's own folder the new file makes Orca reload the panel mid-save.
  set(draft, '')
  try {
    await plugin.request('ideas.add', { workspaceId, text })
    await refresh()
  } catch (error) {
    // Back in the field, to try again.
    set(draft, text)
    set(problem, `Could not save the idea: ${messageOf(error)}`)
  } finally {
    set(adding, 'idle')
  }
}

/** Runs once before the first render; what it pushes to `subscriptions` ends with the panel. */
export function setup(ctx: PanelContext): () => void {
  ctx.subscriptions.push(
    on('workspace.changed', () => void refresh()),
    plugin.on('ideas.changed', () => void refresh())
  )
  void refresh()
  const timer = setInterval(() => void refresh(), REFRESH_MS)
  return () => clearInterval(timer)
}

function NewIdea({ workspaceId }: { workspaceId: string }) {
  const text = read(draft)
  const saving = read(adding) === 'saving'
  return (
    <Row gap="xs">
      <Box grow>
        <Input
          label="New idea"
          labelHidden
          placeholder="New idea…"
          maxLength={2000}
          value={text}
          disabled={saving}
          onChange={(value) => set(draft, value)}
          onSubmit={() => add(workspaceId)}
        />
      </Box>
      <IconButton
        icon="add"
        label="Add idea"
        disabled={saving || !text.trim()}
        onPress={() => add(workspaceId)}
      />
    </Row>
  )
}

function Body() {
  const now = read(view)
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
      return (
        <EmptyState
          icon="lightbulb"
          title="No docs/ideas/ folder"
          description={`Add an idea and ${now.workspace} gets one.`}
        />
      )
    case 'ready':
      if (now.ideas.length === 0) {
        return <EmptyState icon="lightbulb" title="No ideas yet" description="Type one above, or add a .md file to docs/ideas/." />
      }
      return (
        <List label="Ideas">
          {now.ideas.map((idea) => (
            <ListItem
              key={idea.file}
              icon="lightbulb"
              title={idea.title}
              description={idea.summary}
              onPress={() => open(now.workspaceId, idea)}
            >
              <Text muted size="xs">
                <RelativeTime at={idea.modifiedAt} />
              </Text>
            </ListItem>
          ))}
        </List>
      )
  }
}

export default function Panel() {
  const now = read(view)
  const error = read(problem)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Row gap="xs">
          <Heading>Ideas</Heading>
          {now.status === 'ready' ? <Badge tone="accent">{now.ideas.length}</Badge> : null}
        </Row>
        <IconButton icon="refresh" label="Refresh" onPress={refresh} />
      </Row>
      {now.status === 'ready' || now.status === 'missing-folder' ? (
        <NewIdea workspaceId={now.workspaceId} />
      ) : null}
      {error ? (
        <Callout tone="danger" title="Something went wrong">
          <Text>{error}</Text>
        </Callout>
      ) : null}
      {error && now.status === 'loading' ? null : <Body />}
    </Stack>
  )
}
