# New idea field

- Added a text field at the top of the panel. Enter or the + button writes a new file to `docs/ideas/`, creating the folder if needed. Needs no new access.
- Files follow Sort Of's shape, with a `via Lo-Edea` footer. Existing files are never overwritten.
- A failed save keeps the typed text and shows the error.
- Fixed after the first live use: the field kept its text after saving. Most likely cause: the new file made Orca reload the plugin before the field was cleared, which only happens in this project. It now clears first and puts the text back if saving fails.
- Fixed: messages called the workspace "main", because Orca names a project's main workspace after its branch. They now use the project name.

First load in the real Orca app, same day:

- Works: loading with `node_modules/` present, finding the focused workspace, listing ideas, opening one in an editor tab (called through the worker, not pressed).
- Not proven: live updates from the plugin's own watcher. Testing inside this project says nothing, because Orca reloads the plugin whenever a file in its folder changes.
