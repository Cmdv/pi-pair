# pi-pair

Work with Pi in its terminal UI. Keep independent **Works**, share **Plans**, and
optionally learn while you or the model drives. Editor companions provide source
locations, unsaved-buffer checks and read-only diffs—not another chat frontend.

## Install

This checkout targets **Pi 1.5.0** and **Node.js 22.19+**. SDK dependencies are pinned
to 1.5.0. See [acceptance](docs/acceptance.md) for tested runtimes and limitations.

```sh
npm install -g @earendil-works/pi-coding-agent@1.5.0
pi
# Configure your provider in Pi, for example with /login.
```

### From a checkout

```sh
npm ci
pi install "$PWD"
```

Pi loads a local package **in place**. Keep its directory and dependencies available.
For a single launch, use `pi --extension /absolute/path/to/pi-pair/src/index.ts`.
Do not install and explicitly load the same extension twice.

### From a backend artifact

Given a built `pi-pair-0.1.0.tgz`, choose a permanent installation folder:

```sh
npm install --prefix /absolute/path/to/pair-install \
  --omit=dev --legacy-peer-deps /absolute/path/to/pi-pair-0.1.0.tgz
pi install /absolute/path/to/pair-install/node_modules/pi-pair
```

Runtime dependencies still install; `--legacy-peer-deps` leaves the host SDK and
TUI to Pi. The Neovim plugin, all four Emacs libraries and public guides are
included. VS Code uses a separate VSIX. Restart Pi after updates; `pi list` shows configured packages.
Match companion and backend versions. Packaging does not publish a release.

For web research in Plans and Work, we recommend the optional
[pi-web-access](https://github.com/nicobailon/pi-web-access) plugin: `pi install npm:pi-web-access`.
Pair uses its normal tool-permission rules for its research tools; it does not install the plugin for you.

## Start, keys and leaving Pair

Pair is **off by default**, including its permission policy and editor connection.
Loading the extension or restoring a conversation does not enable it.

- **`/pair:start`** activates Pair and opens Home.
- **`/pair:settings`** opens Settings while Pair is active. The **Settings** button below the header tabs opens the same dialog.
- **`pi --pair`** opts in when starting Pi; companion launchers use it.
- **`/pair:stop`** stops live and queued requests, cancels questions, disconnects
  the editor and restores native Pi tools/UI. Saved Plans and Works remain.
- **Ctrl+Alt+/** hides or shows Pair. Hiding does **not** stop its permission policy.

There is no bare `/pair` alias.
Pair needs Pi's interactive terminal mode, not an RPC frontend.

A page action’s red letter or key prefix is its shortcut. Unavailable actions have no active letter key. Text fields own
the letters you type. Dialog buttons use arrows/Tab and Enter, not letter keys;
permission choices have their own displayed keys.

| Key | Action |
| --- | --- |
| `h` | Home |
| `p` | Open the marked Plan reply or question; otherwise visit the current Plan |
| `w` | Open the marked Work reply or question; otherwise visit the current Work |
| `s` | Settings for what you are viewing |
| `b` / Esc | Back; from an item's overview, return Home |
| `?` | Questions, when available |
| `r` | Open the destination named in the reply notice (does not send anything) |
| `i` | Write in Pi's native prompt |
| π / Alt+P | Open Pi chat |

A violet tab marks a conversation with a new reply or question. The notice below
Settings names the exact destination, even when you’re looking at another task
in the same tab. Click the notice or use the marked tab’s key in navigation
mode. Viewing that conversation clears its notice; a reply already visible in
π needs no notice. While editing, letters and Enter still belong to your draft.

**Esc / Shift+Esc** returns from the native prompt to navigation without losing
the draft. Navigation Esc goes back, not abort. **Ctrl+C** stops Pi and returns to
the prompt without clearing its draft or exiting Pair; dialogs and selected text
keep their own handling. Stopped or hidden Pair leaves native keys alone.

`[` and `]` fold the task/card list and right panel where shown. A folded right
panel keeps its dotted divider and `]` to reopen it. Arrow keys move between
controls; Page Up/Down scroll. Dialog titles indicate when Esc closes or cancels.

## Home and tabs

Home is one project-scoped tree: **Plans** with their own-named Works underneath,
then **Without a plan**. Finished items are available through **View**. There are
no separate Plan or Work list pages, and no Learn tab. The tabs are **Home**,
**Plan**, **Work** and **π Pi chat**; an unavailable Plan or Work is not offered.

- **New plan** (`Shift+P`) and **New work** (`Shift+W`) open setup. With a Plan selected, **New work** preselects it.
- **Filter** (`f`) searches names, goals and task text; a row matched by a goal or
  task says so. Arrows and Tab reach it ready to type; Esc clears it, and Esc in
  an empty filter returns to the list. **View** (`v`) chooses which groups are visible. **Manage** (`m`)
  acts on the selected Plan or Work.
- Up/Down selects a row; Right enters a Plan's Works and Left returns to the Plan.
  Down below a Plan's last Work moves on to the next item.
- Each section shows a count and keeps its heading in view; a long section scrolls
  on its own. Rows show kind, an 8-cell progress bar below 100%, state and date;
  the Work Pi has loaded is marked [Current] and other open Works show Paused. The
  focused row's goal, tasks and steps sit above the page bar, and the trail row's
  right names Home's keys.
- A project chooser appears when there is more than one project to choose from.

Opening an item, browsing another project, viewing a brief or changing Settings
starts no model request and leaves Pi's conversation and prompt draft alone.

To browse concrete examples in a **pi-pair source checkout**, run `npm run gallery:install`,
then filter Home by an example’s code, such as `2A`. The [variation gallery](docs/variation-gallery.md) lists the
Plan-linked and standalone Works, learning modes, card types and review states.

**Pi chat** is Pi's actual conversation viewport, including its scrolling,
selection and search. Pair's long request details and workflow tool traffic are
hidden by default. **Show details** (`d`) reveals them; **Stop showing details**
(`d`) hides them again. Ordinary Pi messages and other extensions remain visible.

## Plans: draft, Submit answers and Accept

A Plan owns its goal, shared task definitions, research and implementation briefs.
Its progress counts **Accepted** tasks—not completed Work. A Work's Done count is
independent, even when several Works share the Plan.

**New plan** asks for a name and goal. Pair drafts task outlines and briefs together;
it does not create a Work. The Plan bar offers **Edit plan** (`e`), **New task**
(`n`), **Change order** (`c`), **New work** (`Shift+W`) and **Manage Plan** (`m`).
Manage Plan includes the saved Plan file and, when available, options to place
new tasks before an existing task or ask Pair to reorder them.
**New task** opens a **Name / Description** form for the current Plan. Choose
**Add draft** to send it to Pair; Cancel saves nothing. Placing a task before
another task uses the same form. In **Change order**, select a task in the list and
use **Move up** or **Move down** to preview its position. **Save order** applies
the sequence to linked Works; **Cancel** or `Esc` discards it. Task IDs, acceptance
and Work progress do not change.

A selected task shows its actual state: **Not drafted**, **Drafting**,
**Interrupted**, **To answer**, **Not submitted**, **Ready to accept** or
**Accepted**. **View brief** (`v`) opens a read-only **Brief / Research** reader.
It updates if Pair saves more while you read.

Questions are inline, between the task text and its brief, one index row per
question. **Questions** (`?`) focuses them without folding any panel; they stay
open and editable after Submit and Accept. Answers are saved as you choose them. A
green tick marks an answer Pi has received; an amber one is saved but not submitted
yet, and shows the answer Pi last received beside it. Pending answers survive
leaving and restarting. **Submit answers** sends only new or changed answers, once
every question has one and Pi is idle; while Pi works it waits, and picks still save.

**Accept** (`a`) accepts the saved definition only after its brief is ready and all
answers are submitted. If unavailable, `a` explains what is needed. Changing an
accepted definition or answer requires Accept again, even if you change it back.
Research, drafting and model reports never accept a task for you.

Below the brief, **Works doing this task** shows each linked Work's own status for
the task. The line above the prompt names where it goes: **Send to Task 2 · name**
on a task, **Send to Plan · name** for the whole Plan. **Send to** and **Queue to**
use the same short task name as the task list; the destination itself is unchanged.

Plan chat shows introductory guidance only while the discussion is empty. Activity
appears while Pair drafts and closes when the request ends. The task list still
shows the saved task's status; a green tick means **Accepted**.

After an interruption, **Details** (`d`) shows what happened and **Try again** (`t`)
starts a fresh attempt from the saved draft and answers. Recovery stays available
after a restart, even if you accept an otherwise ready draft. Browsing doesn't
retry the request or acknowledge the failure.

**New work** from a Plan waits for every Plan task to be accepted. Shared edits and additions
explain their impact on linked Works before saving when needed. Existing task
progress and Work conversations stay intact; adding a task never starts it.
See [shared additions](docs/shared-append.md).

In **Manage Plan**, browse the left-hand list to see an explanation and actions
on the right (below the list on narrow terminals). Selecting a row does not run
it. Use `↑`/`↓` to browse, `Tab` to focus an action, and `Enter` to run it. Leave
returns Home without finishing anything. A Finished Plan does not finish its
Works or prevent eligible Work from continuing. A Plan with any linked Work
cannot be deleted; delete those Works separately first.

## Work: setup, tasks and completion

A Work owns its name, goal, profile, learning goals, conversations, cards and local
progress. It can use an accepted Plan or work without a Plan. Several Works can
share definitions without sharing completion, learning results or permission.

**New work** uses the same profile controls as Settings. The final **Start work** action saves it. Choose **Without a plan**
or an available accepted Plan, a name, and an optional multi-line **Goal**.
Enter moves to the next field; Shift+Enter, Alt+Enter or Ctrl+J adds a line.
Only the first Work from a Plan is prefilled with that Plan's name. Later Works
need their own unused names. Cancelling before saving saves nothing.

With Learning On, the first request proposes learning goals and Learn/Build task
choices. **Accept setup** (`a`) saves the proposal; **Edit learning** (`e`) asks for
changes; **Not now** (`n`) leaves setup for later. **Continue setup** (`c`) continues a
failed setup from the saved goal and conversation. It cannot teach, implement or
accept the proposal. Without a Plan, setup can propose Work-local tasks.

With Learning Off, linked Work starts its first eligible task. A standalone Work
with a Goal sends it; without a Goal it focuses Pi's prompt. A failed start keeps
the saved Work and offers **Reopen Work**, rather than creating a duplicate.

The Work overview and task chat share a task rail; ← moves into it.
**Learning** (`l`) opens the selected task's learning steps and **Manage Work**
(`m`) is local to this Work. Depending on its state, Work also offers **Start task**
(Shift+S), **Edit learning** (`e`), **Consult task Plan** (`c`), **Verify code** (`v`) or
**See cards** (`o`). Only the applicable actions appear; the same key is not
assigned twice on one screen. The bar holds only the page's own actions. Use the header for **Plan** (`p`)
or **Settings** (`s`), and Esc or `b` to go back.

While Pi works you can browse and type: your prompt waits and goes, in turn, to
the place you wrote it for. Start, apply and send buttons stay greyed until Pi
has finished; nothing you browse stops or redirects the running request.

Model reports appear in the task's chat with a summary, checks, a pointer to
Changed files in the Interval and a proposed commit message. A report creates no
commit and completes no task. There is no generic Continue button. Follow-ups go
through Pi's native prompt. **Complete task** (`c`) stays available after follow-ups
and changes only this Work. It asks before completing with unread learning steps.
**Continue task** (`c`) reopens a completed task locally, including when its Plan is
Finished.

After the last task is complete, **Finish Work** (`f`) appears. Taskless Work uses
Finish Work as its acceptance. Neither is automatic. Finishing saves this Work
first, then can offer to finish the Plan and other named Works separately.
Cancelling a later choice keeps this Work Finished. Reopening a Work keeps its
completed tasks done.

**Manage Work → Leave** returns Home and keeps the Work saved. Delete removes its
Pair-owned chats, cards, task/learning progress and change snapshots—not its Plan,
other Works, source files, Pi conversations or global learning memory.

### Learning steps and cards

**Guided walkthrough** gives short explanation cards, examples and source highlights
without mandatory probes, quizzes or exercises. **Guided practice** uses current
reasoning, questions and saved-code checks. Conceptual work needs no editor or
source changes. Teaching never authorizes implementation, under either driver.

Standalone learning opens the goal’s **Steps** after you accept setup. There is
no task list unless you ask for an outline. In a Plan, a learning task opens on
its brief and numbered Steps; `o`, Enter on a row, or a click opens the selected
available step. A Build task keeps its own chat and Interval.

Page through a step’s lessons with `<` and `>`. **Cards (N)** (`c`) opens just
that lesson’s numbered cards; **References** opens pins for the whole step.
`r` follows a visible reply cue first, otherwise it opens References. The prompt
names the step, lesson or card you’re talking about. Esc or `b` from Cards or
References returns to the same passage. An appended card stays **new** until
you display its detail, even if you read the reply or restart Pair.

Reading and discussion do not pass a step. For a goal, open **Step info** (`o`)
to continue an eligible reading or view its final summary; for a task, use
**Next step** (`n`). On a question card, submitting a choice saves one attempt
and leaves the feedback readable. A miss leads to review with a fresh question.
On a code card, **Check my changes** verifies saved source, guidance and editor
state before a pass can advance. Neither a summary nor a completed path
finishes a Work or completes a task. Model-written code is not learner evidence.
Learning Off keeps saved steps and answers readable.

See [Work learning](docs/work-learning.md) and [Work UI](docs/work-ui.md).

### Interval and Cards

A goal's or task's Build work collects in intervals: the first edit or new Work
card opens one, and the next handback closes it. The **Interval** panel beside the
chat starts on the latest; `<` and `>` page to older ones without wrapping, and an
older interval you chose stays chosen while new work arrives. Below the pager,
**Changed files** and **Cards (N)** each get half the space and scroll independently.
Cards are newest first.

A yellow `+` (added) or `~` (modified) describes the file relative to its first saved version
in this goal or task. Click a file or press Enter to compare that baseline with the
version recorded at the selected interval, in your editor or in Pair. Neither side
comes from your current working file. Esc returns to the same row. A green ✓ means
you opened that comparison; viewing files is optional and never gates completion.
`v` opens the diff in Pair, `j` jumps to the next file not yet viewed and `u` filters the list.

New task titles are limited to 14 characters. **Task info** (`t`) opens the full
saved title and description of the task you’re browsing, without switching to its Plan.

Click a card's title to open it, or use **See cards** (`o`) to open the selected
interval's newest card even with the panel folded. The Cards reader shows the
interval's numbered titles, the selected card and its own chat. ↑↓ or `<` `>` choose a card; → moves into its chat, where what you
write goes to that card. One Back, from the reader or its chat, returns to the row
that opened it. Only a card linked to a file offers **Edit file** (Enter).

Build shows Activity under the chat only while a request is running there. Click
it to see the request's steps. If a tool fails, click the red `!` or press `!`
in navigation to read the error. Once the
request ends, the panel and its failure cue disappear; the chat heading shows
the goal or task state. Edit and Write entries in chat are one-line notes. Open
**Changed files** for the recorded diff.

## Choosing the Pi conversation for a request

Browsing and saved-only actions do not ask. The first actual prompt after starting
Pi, or after changing its destination, asks **Which Pi session?**. Choose
**Keep current session**, **Start new session**, or **Resume previous session**
when a saved conversation can be restored. Continuing the same item does not ask.
New Plans wait for this choice before being saved.

Cancel sends nothing and restores held text only if it would not replace a newer
draft. A chosen conversation receives the captured text and images once. Keeping
the current conversation retains its messages but ends the old item's permission
to act. Changing the active item waits for its requests and checks to finish.
Saved Plan and Work conversations remain available in a fresh Pi launch; late
replies stay with the item they were sent to.

When an action needs another project, Pair asks to stop and restart there. Type
the prompt or repeat the action after switching; nothing is carried across the
restart. A message may first show **Pending delivery**, then reconcile with saved
history without duplicates. This is display, not a delivery guarantee.

## Settings

Click **Settings** in the header, use `/pair:settings`, or press `s` while browsing.
The title names the Work you are editing; opening Settings does not adopt it.
Use ↑/↓ in **Sections**, then → or Enter to enter the editor. From a closed
field or action, ← returns to the selected section. In an open dropdown, Enter
chooses and Esc cancels the highlight. Esc in the main dialog closes Settings.

**Work profile** and **Tests** apply only to this Work:

- **Driving:** You drive / Model drives.
- **Learning:** Off / On; when On, **Approach:** Guided walkthrough / Guided practice.
- **Help:** Hints / Examples / Solution.
- **Model pauses:** After a small change / After the task.
- **Test style:** Only when asked / With changes / Tests first (TDD).
- **Run tests:** Only when asked / Before task hand-back / After each change.
  TDD runs checks after each change while retaining your saved preference.

The Permissions section has **Save to**, **Asks appear**, **Ask before edits**,
**Ask before other tools** and **Show diffs**. The scope words are **This Work**,
**This project**, **Everywhere** and **Until Pi closes**, where applicable.
**Tool rules** (`t`), **Add rule** (`a`) and **Show files** (`s`) manage permission
settings. **Edit goals** (`e`) edits the Goal and Learning goals;
**Manage memory** (`m`) opens learning memory. **Back** (`b`) returns.
Digits 1–4 jump between sections. Defaults do not alter existing Works or requests.

## Optional global learning memory

Memory is on by default unless you switched it off. Learning On asks before
changing a saved Off preference. Work learning under either driver can propose a
compact observation from actual reasoning or a submitted result. You review and
choose **Save observation** before anything is saved globally. Model reports and
code do not establish independent learner achievement; checked code's author may
be unknown.

**Settings → Learning memory → Manage memory** lets you inspect, correct, forget,
import and export observations. Original project names are retained; recall
prefers the current project and explicitly linked origins. Pair uses at most six
dated observations for one exact concept/context query in a request, then checks
your current reasoning. Older observations are starting points, not ability labels.

Exports exclude private code and Work conversations. Import is reviewed and does
not enable memory or re-check an observation automatically. Deleting a Work keeps
global observations. Forget is separate; it does not erase local history,
transcript copies or external backups. See [learning memory](docs/learning-memory.md).

## Permissions, editors and file safety

Pair owns its permission gate. First explicit start creates missing global
settings that ask before tools; it never replaces existing settings. Global,
trusted-project and temporary rules compose. Exact Pair workflow tools bypass
policy prompts only after their operation and ownership checks. Other extensions
do not. A denial cannot be retried through another tool. See
[permissions](docs/permissions.md).

Permission buttons show their own keys and scope. **Yes** permits this action;
**Yes for this task** or **Yes until Pi closes** gives the displayed temporary
scope. **Always** edits a saved rule; **No** and **No, and say why** refuse.
Review diffs when offered before allowing.

Guarded writes recheck the active task, saved file contents and editor before
saving. No configured editor means saved-file protection only. An expected editor
with unsaved or uncheckable buffers, a lost connection, missing capability,
timeout or cancellation **blocks** writes. It never falls back to editor-free
mode. Previews are read-only. There is no automatic save, reconnection, rollback
or bypass retry. A focus-sensitive permission-preview limitation remains; see
[known limitations](docs/acceptance.md#known-limitations).

Errors name **VS Code**, **Emacs** or **Neovim** only after that editor identifies
itself. Reconnect with **Pi Pair: Start** in VS Code, **M-x pi-pair** in Emacs or
**:Pair** in Neovim. Before identification, the instruction is to restart Pi from
your editor's Pair command.

| Surface | Boundary |
| --- | --- |
| Plain Pi terminal | Work, Plans, learning, cards and guarded saved-file tools; no unsaved-buffer visibility. |
| [Emacs / Doom + Ghostel](editors/emacs/README.md) | Four-library add-on; Emacs 29.1+, Ghostel 0.59.0+. Launch with `M-x pi-pair`; source/buffer/diff bridge, no pi.el frontend. |
| [Neovim](editors/neovim/README.md) | Neovim 0.10+ on macOS/Linux; launch with `:Pair`, using the built-in terminal and source/buffer/diff bridge. |
| [VS Code preview](editors/vscode/README.md) | Local trusted desktop VS Code 1.140+; separate VSIX, **Pi Pair: Start**. No webview/comments/reply frontend. |
| [Zed](editors/zed/README.md) | No implemented companion; an ordinary terminal has plain-terminal limitations. |

Launch-owned credentials are not discovery files or global terminal settings.
An unrelated terminal cannot acquire an editor from its parent process. Reload
the companion and deliberately launch a fresh terminal after updates. Tests or
one editor's walkthrough do not establish acceptance on every platform.

## Saved files and privacy

The database is **`~/.pi/agent/pi-pair/workspace.sqlite`**, relative to
`PI_CODING_AGENT_DIR` when set. Plans and Works are independent saved items.
Generated Plan Markdown in `pi-pair/exports/projects/` is not imported, and edited
exports are not overwritten. **Settings → Permissions → Show files** gives setting locations.

Multiple Pair instances can use the same project or Work. **You coordinate
overlapping code changes**, as with ordinary Pi. Cancelling affects only that
instance's requests, not another instance's running commands. Short SQLite
transactions and conflict checks protect saved records. Brief maintenance and
memory operations can hold a lock.

Pair uses Node's built-in `node:sqlite`; no SQLite server or CLI is needed.
Restart older Pair instances after upgrading. Invalid records are not silently
reset and development JSON stores are not imported. See
[storage](docs/workspace-storage.md) and [performance](docs/workspace-performance.md).

Saved conversations, cards, reports and learning progress survive without the
original Pi transcript. Restoring history does not restart tools, restore tool
permission or make unfinished checks pass. Keep local `.pi/` files, snapshots,
logs, transcripts and backups private and out of Git. Removing the package does
not erase its data.

## Development checks

```sh
npm ci
npm run check
npm test
npm --prefix editors/vscode ci
npm --prefix editors/vscode run check
npm --prefix editors/vscode run package
```

`npm pack --pack-destination /absolute/output/dir` builds a backend artifact.
Inspect the tarball and fresh VSIX before distributing. Companion build files,
tests, local investigations, transcripts and backups are not backend package
content. GitHub Actions checks the project and builds artifacts only after the
checks pass; it does not publish them. See [release preparation](docs/releasing.md)
for the remaining checks, account setup and distribution steps.

This is a greenfield project. Tests protect current features and safety
guarantees, not retired UI designs, formats or old test counts. Keep regression
coverage for current behavior; do not add migration coverage for retired fields.
[Acceptance](docs/acceptance.md) records automated results, the C01–C18 trace and
separately pending live walkthroughs. Passing tests is not live acceptance or
measured learning improvement.

## Licence

GPL-3.0-or-later; see [LICENSE](LICENSE).
