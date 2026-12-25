# Copy an idea's path from the right-click menu

- The right-click menu has "Copy path", below Edit, for active and done ideas. It copies the full path of the file, which is in the project's main checkout.
- It is off while the idea is getting its name, as the path is about to change. If copying fails, the panel says why.
- The idea and the list stay as they are. No new plugin capabilities.

How: the panel asks the worker (new request `ideas.copyPath`), which runs `osascript`. Orca's plugin API has no clipboard. Not `pbcopy`, because that garbles letters such as `ü` when the environment does not name UTF-8, as can happen for an app started from the Dock.
