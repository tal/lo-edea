// The panel <-> worker contract, declared once: src/panel/ and src/worker.ts both read it.

export type Idea = {
  /** File name inside docs/ideas/, such as `have-radar-and-sonar.md`. */
  file: string
  /** Without the emojis. */
  title: string
  /** The 2-3 emojis that end the heading in the file; empty when there are none. */
  emoji: string
  /** First paragraph that says more than the title; empty when there is none. */
  summary: string
  modifiedAt: number
}

/** What the panel puts before an idea's title, and what its agents' tabs are named after. */
export const slugOf = (file: string): string => file.replace(/\.md$/i, '')

/**
 * `building`: an agent is working on it, whatever the work is: planning, refining, building or fixing. `ready`: that
 * agent is done and the user has yet to check it. Forgotten when Orca quits, whatever the history in the idea's file says.
 */
export type IdeaState = 'normal' | 'building' | 'ready'

/**
 * How the agent that an idea is sent to builds it. `std`: as it sees fit. The others: with one of Claude Code's dynamic
 * workflows, of that size.
 */
export type BuildStyle = 'std' | 'dynamic-small' | 'dynamic-medium' | 'dynamic-large'

/**
 * Where the agent that builds an idea works. `here`: in the workspace the panel shows. `new-worktree`: in a new
 * workspace, with a branch of its own.
 */
export type BuildPlace = 'here' | 'new-worktree'

/** While `naming` is running the file is about to get another name or its emojis, so nothing may use it. */
export type ListedIdea = Idea & { naming: 'idle' | 'running'; state: IdeaState }

/** An idea in docs/ideas/done/, where its `file` is. */
export type DoneIdea = Idea & { doneAt: number }

/** Which listed idea came from an `ideas.add` request, by that request's `id`. */
export type AddedIdea = { id: string; file: string }

/** `workspace` is what to call it on screen: the project's name when Orca knows it. */
export type IdeasView =
  | {
      status: 'ready'
      workspaceId: string
      workspace: string
      /** The active ones, newest first. */
      ideas: ListedIdea[]
      /** Last finished first. */
      done: DoneIdea[]
      added: AddedIdea[]
    }
  /** The workspace has no docs/ideas/ folder (yet: the worker watches for it). */
  | { status: 'missing-folder'; workspaceId: string; workspace: string }
  /** The workspace is on another host, where the worker cannot read files. */
  | { status: 'remote'; workspaceId: string; workspace: string }
  | { status: 'no-workspace' }

declare module 'orca' {
  interface PluginRequests {
    /**
     * The ideas of the focused workspace's project, from its main checkout. Also points the watcher at that workspace, and starts picking missing emojis and
     * shorter names for long ones.
     */
    'ideas.list': { output: IdeasView }
    /** Picks a name and emojis, and writes a new idea file, creating docs/ideas/ if needed. `id` can be any new text. */
    'ideas.add': {
      input: { workspaceId: string; text: string; id: string }
      output: { status: 'added'; file: string }
    }
    // From here on, each fails with `conflict` while the idea's `naming` is running.
    /** Moves one idea to docs/ideas/archive/; `file` is its name there. */
    'ideas.archive': { input: { workspaceId: string; file: string }; output: { status: 'archived'; file: string } }
    /** Moves one idea to docs/ideas/done/, for a user who checked it; `file` is its name there. */
    'ideas.finish': { input: { workspaceId: string; file: string }; output: { status: 'finished'; file: string } }
    /** Moves one idea to the macOS Trash. */
    'ideas.delete': { input: { workspaceId: string; file: string }; output: { status: 'deleted' } }
    /** Starts a new Claude with one idea to plan, in the workspace or in a new one, and shows its terminal. */
    'ideas.send': {
      input: { workspaceId: string; file: string; style: BuildStyle; where: BuildPlace }
      output: { status: 'sent' }
    }
    /** Starts a new Claude that asks what the idea means and rewrites its file, and shows its terminal. */
    'ideas.refine': { input: { workspaceId: string; file: string }; output: { status: 'sent' } }
    /** Shows the terminal of the agent that is building an idea. Fails when that does not work, saying why. */
    'ideas.showAgent': { input: { workspaceId: string; file: string }; output: { status: 'shown' } }
    /** Opens one idea in an Orca editor tab, going to the main checkout's workspace for it; `folder` says where it is, an active one if left out. */
    'ideas.open': {
      input: { workspaceId: string; file: string; folder?: 'active' | 'done' }
      output: { status: 'opened' }
    }
    /** Puts the full path of one idea's file on the clipboard; `folder` is as for `ideas.open`. */
    'ideas.copyPath': {
      input: { workspaceId: string; file: string; folder?: 'active' | 'done' }
      output: { status: 'copied' }
    }
  }
  interface PluginPanelEvents {
    /** Something under docs/ideas/ or an idea's state changed, or its `naming` ended: ask for `ideas.list` again. */
    'ideas.changed': { workspaceId: string }
  }
}
