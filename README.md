# pi-pair

Pair with Pi: agree a plan, choose who writes the code, and keep work, notes and
learning visible in Pi's terminal UI. Editor companions provide source, buffer
checks and read-only diffs—not another chat or permission frontend.

## Install

This checkout targets **Pi 1.4.0**, the current stable release selected for this
unreleased project. SDK dependencies are pinned to that exact version, not a
floating `latest` range. Use Node.js **22.19+**. See the
[acceptance record](docs/acceptance.md) for the versions and checks actually
exercised; automated checks do not establish live editor acceptance.

```sh
npm install -g @earendil-works/pi-coding-agent@1.4.0
pi
# Configure your provider in Pi, for example with /login.
```

### From a checkout

From the repository root:

```sh
npm ci
pi install "$PWD"
```

Pi loads a local package **in place**; it does not copy it or install its npm
dependencies. Keep that directory and its dependencies available. For one session
instead, use `pi --extension /absolute/path/to/pi-pair/src/index.ts`. Do not
install and explicitly load the same extension twice.

### From a backend npm artifact

A backend tarball can be installed without a development checkout. Given an
actual built `pi-pair-0.1.0.tgz`, choose a permanent, writable installation folder:

```sh
npm install --prefix /absolute/path/to/pair-install \
  --omit=dev --legacy-peer-deps /absolute/path/to/pi-pair-0.1.0.tgz
pi install /absolute/path/to/pair-install/node_modules/pi-pair
```

`--legacy-peer-deps` leaves Pi's host packages to the installed Pi runtime; it
does not upgrade the pinned SDK or install another agent. The backend's runtime
dependencies still install normally. The tarball includes all four Emacs
libraries and the public guides. VS Code is a **separate VSIX**, not a frontend
bundled into the backend npm package.

Restart existing Pi processes after installation or updates. `pi list` shows
configured packages. Match backend and companion revisions. These instructions
make no claim that a version is published to npm, the Marketplace or a Git tag;
use the artifact or checkout that contains the intended changes.

## Explicit start and stop

Pair is **off by default**, including its permission policy and editor connection.
Installing/loading it, or restoring a Pi session, does not enable Pair.

- **`/pair:start`** starts Pair and opens Home.
- **`/pair:stop`** stops Pair, cancels active/queued work, questions and approvals,
  disconnects its editor, and restores native Pi tools and UI. Saved items remain.
- **`pi --pair`** is an explicit terminal-startup opt-in. The editor launchers use
  it; ordinary `pi` does not.

Only `pair:start` and `pair:stop` are registered slash commands. There is no bare
`/pair` or `/pair-stop` alias. `/pair:start <name>` can select an existing plan.
**Ctrl+Alt+/** hides/shows the view while Pair is running; hiding does not stop
its permission policy or queued work. Use `/pair:stop` to turn Pair off.

Pair requires Pi's interactive terminal mode. RPC/non-interactive frontends are
not an alternative Pair UI. Other extensions, including permission extensions,
remain under their own lifecycle and control.

## Home: Plan, Work and Learn

Home has three doors and an indexed Library of open/closed items. Creating or
viewing an item does not itself grant a model permission to implement it.

- **Plan:** create tasks, discuss their direction, answer saved questions and
  approve each task's text to generate its **Implementation brief**, reusing saved
  **Research**. These are separate, independently expandable sections. Answers,
  research and saved drafts are not approvals. A task Wave stops at a saved draft.
  The progress meter counts actual approved/done tasks, not merely filled-in text.
- **Work:** use an approved plan or create standalone work. Choose a task and
  explicitly start the requested work. A used plan is read-only from Work;
  explicitly requested task additions can append complete approved tasks without
  rewriting existing tasks, approvals or completion, and without starting them.
- **Learn:** create a standalone lesson or attach learning to an available
  approved plan. Learning follows the user-writing mode and has its own saved
  path and evidence; it does not approve or complete plan tasks.

Open/closed item menus provide deletion with confirmation. Deleting Pair records
is not deletion of source files or Pi's native conversation files. Stop active
work before deleting its item.

A model handback and passing checks do **not** mark a task done. Reports state
whether implementation is complete; completed reports include a commit message.
The user reviews and completes the task explicitly. After handback, **Mark task
complete** remains available while idle, even after follow-up questions or resume.
A checkpoint, blocker or partial handback does not start the next task.
See [Work UI and action states](docs/work-ui.md) for the actual mode/status controls
and saved-plan behavior.

### Options and tests

**Options** (`o` in navigation) has Pairing, Tests, Permissions and Learning memory
sections. These are user controls, not settings the model can silently submit.
Pairing selects **Model writes** or **You write**, learning **Off / Explain /
Lesson / Deep**, the user's **Hints / Examples / Solution** help level, and model
pauses after a small change or the requested task. Changing mode never revives an
old request's edit authority.

Testing is separate: choose test creation **Only when asked / With changes /
TDD**, and running **Only when asked / At handback / After each change**. TDD
requires running after each change. These guide the model's implementation and
verification work; they are not a command sandbox. Read-only discussion and
note-only handbacks do not trigger tests. Relevant unchanged checks need not be
rerun just to finish a response. Runtime safety checks remain active regardless
of testing choices.

### Prompt, navigation and notes

Use **`i`** to enter the prompt and **Esc / Shift+Esc** to return to navigation,
keeping the draft. In navigation, Escape goes back; it does not abort the model.
**Ctrl+C** stops active work and returns to the prompt without clearing its draft
or exiting Pair; selected text and modal controls retain their own handling.
Stopped/hidden Pair leaves native Pi keys alone. VS Code scopes modified Escape
to its own terminals; the Emacs guide explains the navigation-only Doom leader.

Work and Learn keep Pair-owned dialogue and notes. **Notes** (`n`) shows open
notes; **Chat notes** (`a`) includes the current conversation's done notes.
Expanded notes keep actions visible while their reading area scrolls. Note code
and revisions are captured evidence, not a live mirror of the source. Discussion,
checks and Done/Dismiss stay in Pi. With an editor, explicit source navigation
focuses the current file; passive display/highlighting preserves terminal focus.

Pair records restore Work/Learn continuity without the originating Pi transcript.
They do not restore active requests, approvals to execute, unsent editor drafts,
fresh source-read proof or old write authority.

### Saved learning journeys

In **You write + Lesson/Deep**, initial probes collect actual reasoning before a
small read/code/answer path is saved. Discussing a step or asking for help does
not advance it.

- A taught Lesson reading step waits for explicit **Next**. Deep does not offer
  unchecked reading as evidence of understanding.
- Graded choices are shuffled once, have no recommended answer, and wait for
  **Submit answer**. There is one attempt; feedback and the separate **Continue**
  action follow either outcome. An incorrect answer asks for diagnosis/repair,
  not a retry or mastery claim. Ordinary Pair questions are separate decisions.
- A code step links to a real guidance note. Save your change and choose **Check
  my changes**. A result is provisional until the request settles. A pass waits
  for clickable/keyboard-selectable **Next**, which rechecks source, editor state
  and guidance. Failed, interrupted, dismissed or stale evidence never unlocks it.

Off, Explain and model-writing modes preserve progress but pause these actions.
Only explicit user controls advance the saved position. Pair keeps no learner
score and makes no claim of measured learning improvement.

### Optional cross-project memory

**Options → Learning memory → Manage memory** is disabled by default. Inspect,
correct, Forget a topic/everything, choose a location, or review private
export/import backups. Enabled human-driven lessons can propose compact
observations from actual saved reasoning, submitted questions or settled code
checks. Every proposal needs your review and explicit Save; none is automatic.

A lesson can explicitly recall at most six dated observations for one matching
concept/context grounded in its current request. These are historical hypotheses
for probes and connections—not mastery, local reasoning, source proof or a reason
to skip current application checks. Forget/disable/correction/location changes
invalidate requests that consumed stale memory. Global observations survive
lesson deletion and package removal; Forget does not erase local history, Pi
transcript copies or external backups. See [Learning memory](docs/learning-memory.md).

## Permissions and file safety

Pair has its own permission gate; no separate permission extension is required.
On the first explicit start it creates a missing global config with
`{"permission":{"*":"ask"}}`. An existing file is never replaced. Configure:

- Global: `~/.pi/agent/extensions/pi-pair/config.json` (or under
  `PI_CODING_AGENT_DIR`).
- Trusted project: `<project>/.pi/extensions/pi-pair/config.json`.
- Session choices through Options/permission dialogs.

Global, trusted project and session rules compose; missing rules ask. Registered
extension tools use the same policy, not a package/prefix allowlist. Automatic
handling is limited to the exact registered Pair workflow tools **after** their
authority checks. It does not exempt edits, shell commands or arbitrary tools.
For example, explicitly allowing ACP's ordinary context tools is configuration,
not a new authorizer integration:

```json
{
  "permission": {
    "compress": "allow",
    "decompress": "allow",
    "search_context": "allow",
    "acp_status": "allow"
  }
}
```

Merge rules rather than replacing an existing configuration. Context restoration
must not use arbitrary file-export options to bypass native write safeguards.
Other permission extensions remain independent; importing their rules requires
your explicit choice and does not import Yolo/authorizer settings.

A denial must not be retried through another tool or shell command. Correcting an
ordinary invalid input after inspection is different from a denial. Approval is
not a sandbox and does not override request/driver, target, version or editor
checks. Shell/web/extension tools reach the normal gate when available; Pair does
not mechanically sandbox arbitrary extension implementations.

Before guarded `edit`/`write`, Pair checks the originating request, canonical
target, expected saved bytes and editor state, then rechecks immediately before
saving. Project symlink escapes and stale inputs are refused. Reporting work,
stopping Pair or changing request/task/mode cannot transfer authority to a late
operation.

- **No configured editor:** saved-file-only protection; unsaved buffers are not
  visible. Reads return saved content.
- **Configured editor:** dirty buffers, missing capability, disconnection,
  malformed replies, timeout or cancellation block the write. An expected editor
  never silently becomes editor-free operation.
- **Preview failure:** Pi still shows the exact proposed diff. Closing/failing a
  visual preview cannot erase your decision, but mandatory buffer/version checks
  can still refuse the save. Editor previews never apply or approve changes.
- **Newer disk contents:** newer bytes win. Pair does not undo earlier saved
  changes or silently refresh a stale baseline. Check/save the source and give a
  fresh, explicitly scoped request before continuing; rereading is not authority.

There is no automatic buffer save/sync, rollback, reconnection or bypass retry.
See [Permission configuration](docs/permissions.md) for trusted scopes, ordered
rules, review settings, timeouts, notifications, logs and recovery limitations.

## Editors

| Surface | Current boundary |
| --- | --- |
| Plain Pi terminal | Plan/Work/Learn, questions, notes and guarded saved-file tools. No editor discovery or unsaved-buffer visibility. |
| [Emacs / Doom + Ghostel](editors/emacs/README.md) | Standalone four-library add-on, Emacs 29.1+, Ghostel 0.59.0+. First launch arranges a missing native module through Ghostel's supported setup. No pi.el frontend dependency. |
| [VS Code companion preview](editors/vscode/README.md) | Local trusted desktop VS Code 1.140+. Separate VSIX launches Pi with `--pair`; source opening/focus, buffer checks, temporary highlights and read-only snapshots only. No webview/comments/reply frontend. |
| [Zed](editors/zed/README.md) | No companion implemented. An ordinary terminal has the plain-terminal limitations above. |

Use `M-x pi-pair` or **Pi Pair: Start** for an authenticated launch-owned bridge.
An unrelated terminal does not acquire its editor by process ancestry or by
loading Lisp. Credentials are not discovery files or global terminal settings.
After companion/Lisp updates, reload that editor component and deliberately
launch a new terminal; Pi's `/reload` alone does not update the host companion.
Actual platform/editor acceptance is recorded separately, not inferred from a
successful build or headless fixture.

## Saved records and privacy

Project records are under `.pi/pi-pair/`:

```text
index.json
plans/<name>/plan.json
plans/<name>/plan.md
plans/<name>/work.json
no-plan/work/<uuid>/work.json
no-plan/lessons/<uuid>/work.json
```

JSON is authoritative; `plan.md` is generated and never imported as edits.
Pair-owned dialogue, immutable note chunks/revisions, task state and lessons live
in these records. Pi session references are display provenance, not execution
authority. Project records are not a transactional multi-process database: avoid
concurrent writers to the same item. Optional global learning memory has its own
private location, locking and stale-write protections.

Logs, records, source snapshots, Pi transcripts and backups can contain private
code/text. Keep local `.pi/` data out of version control and inspect any material
before sharing. Installing/removing a package is not a data-erasure command.

## Development, artifacts and acceptance

From a checkout:

```sh
npm ci
npm run check
npm test
npm --prefix editors/vscode ci
npm --prefix editors/vscode run check
npm --prefix editors/vscode run package
```

Build a backend artifact with `npm pack --pack-destination /absolute/output/dir`.
Inspect the actual tarball and fresh VSIX, not only a dry run or source manifest.
The backend file list deliberately excludes companion build/test scaffolding,
local planning/diagnostic material, backups, logs, sessions and generated VSIXs.
The separate VSIX build cleans old output before compiling the active graph.

[Acceptance record](docs/acceptance.md) separates automated checks, installed
artifact probes, native startup fixtures and human walkthroughs. Stage 6 is still
in progress: passing tests is not full editor/terminal/model acceptance. No tmux
walkthrough is included.

## Licence

GPL-3.0-or-later; see [LICENSE](LICENSE).
