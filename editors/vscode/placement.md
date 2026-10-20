# Task 5 placement decision

Use a small extension-local **webview editor**, not a TreeView, for locations.
The [Tree View contribution contract](https://code.visualstudio.com/api/references/contribution-points#contributes.viewsContainers)
provides Activity Bar/Panel containers, not a lower-left editor-grid leaf.
A global panel or sidebar does not satisfy the approved layout.

Before implementing the navigator, `check:placement` ran in a real VS Code
1.142.0 macOS Extension Development Host. It created the actual source editor,
a native anchored comment, a native right-hand terminal and an inert webview
editor below the source. Measured rectangles (CSS pixels):

| Area | x | y | width | height |
| --- | ---: | ---: | ---: | ---: |
| Source | 223 | 36 | 220 | 423.58 |
| Locations | 223 | 459.58 | 220 | 228.08 |
| Pi terminal | 443 | 36 | 220 | 651.66 |

The first probe showed that `preserveFocus` does not target group-splitting
commands: the active source group must be selected explicitly before splitting.
The native split initially minimized the source. The successful probe used
`vscode.getEditorLayout` immediately after the split and changed only the new
pair's sizes to 65/35 with `vscode.setEditorLayout`; all other entries remained
unchanged. It never restored an old whole-window layout. Production must restore
the captured focus after structural setup and must not type terminal input.
Unsupported/moved group relationships must be reported, not silently approximated.

This proves placement only, not draft/permission routing, native Windows/Linux,
minimum-version compatibility, accessibility or the complete task-5 acceptance.
The navigator must use task 4's state, inert labels, local assets and typed actions;
it is not another source renderer or chat frontend.
