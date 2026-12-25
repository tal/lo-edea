# Finished ideas move to done/

- New agent tool `finish_idea` moves an idea from `docs/ideas/` to `docs/ideas/done/`, which takes it off the panel. The folder is created on first use; a taken name there gets `-2`.
- The Send to agent prompt tells Claude to call it once the whole idea is built and its check passes, or to move the file itself if it lacks the tool.
- The agent alone decides an idea is done. Ideas built some other way stay in the list unless that agent calls the tool.
- Archiving and finishing share one move function, and the file name check moved from the worker to `src/ideas.ts`.
