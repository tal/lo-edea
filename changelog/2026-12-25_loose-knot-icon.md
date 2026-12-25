# New icons: a loose knot

- The Ideas panel's icon in Orca's sidebar is now a thought that twists into a loose knot, instead of Orca's plain `lightbulb`.
- The drawing is `design/icon/loose-knot.svg`. Orca does not load SVG files as panel icons, so `orca-plugin.json` holds a copy of its path; change both together.
- `design/icon/project-icon.png` is the same knot on an amber tile, for the project's icon in Orca. Orca keeps its own copy, set by hand with Upload PNG; it is drawn from `project-icon.svg`.
- Orca asks to approve the plugin again after a change of the panel icon. The access is the same.
- The first version used the similar `tangled-thought` by mistake.
- `design/icon/` needs `git add -f`: Tal's global `.gitignore` has `Icon`, which also matches this folder on macOS.
