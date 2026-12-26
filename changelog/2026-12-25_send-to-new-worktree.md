# Send an idea to a new worktree

- Every active idea has a New worktree button and right-click menu item next to Send to agent. Both open the same menu: Std, or Dynamic small, medium or large.
- A pick there creates an Orca workspace (new branch and worktree) named after the idea's slug, starts Claude in it with the build prompt, and switches to it. Send to agent works as before.
- The prompt in a new worktree has the idea's full path. After you say the build is good, the agent commits on its branch, finishes the idea, then asks whether to merge, open a pull request or leave the branch.
- It is refused, before anything is made, when the idea file is gone, Orca has no project for the workspace, or the project has no main checkout that a new worktree would find (no Git, a submodule, a bare repository).
- A second New worktree for an idea is refused while Orca is still making the first.
- The panel waits up to 2 minutes for a new worktree, and the idea stays marked as being built for up to 10 minutes until its agent starts. Both would otherwise look like a failure too early and invite a second worktree.
- `ideas.send` now needs `where`: `here` or `new-worktree`.
- The plugin asks for one more capability, `workspace:create`, so Orca asks for approval again.

Why: the idea was to have a button that sends it to a new workstream. Tal chose that this means a new worktree, with the same size menu as Send to agent, and that the agent commits and then asks what becomes of the branch.

Learned:

- The worktree starts from Orca's default base for the project, usually the remote's main branch, so unpushed commits and uncommitted changes are not in it. `orca repo set-base-ref` changes the base.
- A panel request times out after 30 s unless it asks for longer, at most 120 s. The first version did not ask for longer, so a slow create would have been shown as failed although it goes on. That can now only happen after 120 s.
- From reading Orca's code: it refuses to create a workspace for a project whose setup script is set to ask first, and, depending on a project setting, it starts Claude only after the setup script. The "being built" mark of an agent that has yet to start used to last one minute everywhere, which such a script can outlast.

The tests use Orca's mock host, so creating a real worktree from the panel was not tried.
