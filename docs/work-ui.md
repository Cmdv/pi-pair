# Work UI and explicit action policy

Work and Plans are independent records. Learning is an optional panel of each
Work, under either driver. This guide describes the implemented UI; see
[acceptance](acceptance.md) for automated evidence and separately pending live
walkthroughs, not a promise of native editor acceptance.

## Home, panels and ownership

Home is the only Plan/Work collection page: Plans with nested Works, Works without
a plan, and Finished. Each Work has its own name and done count; each Plan counts
accepted tasks. View filters both kinds of Work, and only visible children affect
a Plan's sort time. Search matches names, goals and task names; matching children
keep a dimmed parent, and a row matched only by a goal or task name says which.
[Current] is independent of keyboard focus and stays beside the state word when
the row narrows; other open Works show ● Paused in a dim yellow, and finished items a
green ✓ beside a quiet Finished. Rows
are the rulebook's scene 5: ▌ and a bold name for focus, no stripes, kind in its
page colour, an 8-cell bar below 100%. Ready for review is amber everywhere, so it
stands apart from blue selection and [Current]. Refresh cannot
activate a replacement with the Enter intended for a deleted row. Home's bar has
New plan (`Shift+P`) and New work (`Shift+W`); `/pair:stop` leaves Pair.

Tabs read **Home · Plan · Work · π**, without names or breadcrumbs. Unavailable Plan
and Work tabs are dim. Each remembers its chosen item, task/step/card, panel folds,
focus and reading position. Opening another Plan leaves the chosen Work alone.
With no Work chosen, `w` uses the chosen Plan's Works: one opens directly, several
open a dropdown, and none explains that **New work** creates one. `p` can find the
chosen Work's Plan. Project selection lives on Home, not on detail pages.

A Work has tasks on the left, the selected task in the centre and a side panel:
the **Interval** for build tasks (and a goal-only Build Work), task chat for
learning Steps, and step chat inside a step. Inside a step, cards replace tasks on the left. Learning setup is an
unnumbered first row, not part of task completion, with setup chat in the centre
and no side panel. Setup has its own persistent conversation across task switches;
sending there is read-only and never becomes task delivery. A Plan has tasks on the
left, task text/questions/brief and
**Works doing this task** in the centre, and Plan chat on the right. Work rows show
each Work's own task completion, not shared Plan delivery status.

`[` folds the task/card list to its reopen key and compact rows, without a title.
`]` folds the right panel to a single reopen key beside its dotted divider. The left list uses
20 columns when open and four when folded; it starts folded below 96 columns.
In Plan and Work, ↑↓ in the list shows that task immediately. A goal-only Build Work has no list. The
right panel is about 28% of the width (26–38 columns) and folds when the centre
would be under 34 columns; it never replaces the centre. Very narrow layouts use
bounded choices/readers. There is no overview or idle Next block: actions are on
the wrapping page bar. A blank row separates its buttons from the page unless
space is needed to keep the buttons visible. Lane dividers are quiet grey. The centre lane's heading names the task (or Work chat) with its state word
at the right. New task titles are limited to 14 characters; put the detail in the
description. The list, centre heading and prompt’s **Send to**/**Queue to** line
use the same compact task name without changing its saved name, acceptance or
where the prompt goes. **Task info** (`t`) on a Work task opens its
full title and description without switching to the Plan. The selected task row
and its state word are both filled; when focused, the amber cursor spans both lines.
On a learning Task, Right or Tab from Tasks focuses its introductory text only
when that text needs scrolling; otherwise it goes straight to Lessons. Only the
focused subsection has a teal heavy rule: the task title for introductory text,
or Lessons for the lesson list, never both. Down at the end of the introduction
enters Lessons; Up from its first lesson returns to a scrollable introduction.
Messages leave the lane’s first column free for the amber cursor. The title strip
and tinted body start in the next column; file notes keep their status glyph there.
`/pair:start --tasks` opens a separate task-list discussion page without sending a
request or authorizing implementation. See [navigation](work-navigation.md).

Opening another Plan, Work or task never starts a model turn, adopts an execution
owner, selects a runtime task or cancels work. Saved/foreign content stays readable.
An explicit conflicting start uses **Which Pi session?**; free/current continuation
is silent. Every later conflict asks again. Cancellation preserves a newer draft;
confirmed held text and images replay once. Foreign-project activation offers a
stop/restart without replaying the prompt or action.

The title line names the displayed item and its metadata, with times such as
"today 14:16". Reading a card
in Pi's unchanged current context may save its read marker, but task selection and
panel navigation never acquire execution authority. Esc backs out one level
through dialog, side/bar focus, step, task list and Home on the originating row.
Esc on Home does nothing, and Pair navigation never interrupts a running model.

## Contextual Help

**+ Help** sits at the bottom right, including on Pair dialogs and Pi chat.
Help stays blue and the red **+** marks the shortcut. Click it or press **+**
while navigating to open a Settings-style reader for the page or dialog you are viewing.
While typing, + stays part of your text; Alt+H and F1 remain Help aliases.
Up/Down selects a section; Right or Enter enters its text. Left returns to sections. Tab/Shift+Tab moves between sections, text and Close.
Up/Down, PgUp/PgDn and the wheel scroll the text. Only Read turns blue when
the text has focus; the article title keeps its normal color and inactive section
labels are quieter. Close is inset one cell from the frame.
Close, Esc or + returns to the same page or dialog, keeping its draft, selection,
focus and reading position.

Help is reading only: it cannot save a setting, answer a question, send a message
or start work. Pi's capturing dialogs keep priority over the shortcut. In native
chat a reserved footer row stays above the prompt, rather than covering input.
Crowded page bars keep their controls on a separate row. Narrow readers put the
section list above the text; long text scrolls without moving Close.

Help covers Home and its View filter, projects and previews, Plans, task details
and questions, Brief/Research, New plan and New task, linked Works, task order and
Pi chat. The rail includes only sections about the current page or dialog, not a
site-wide manual, and has no separate "Using Help" section. Home explains the rows
and filters actually shown, with short Plan and Work overviews; it does not teach
a Work's driver/learning workflow. Labels, bullet lists and highlighted control
examples break up the reading text. Creation forms, project
Choose/Manage, and Brief/Research each explain their current surface. Plan help
reflects empty, drafting, accepted, finished and preview states. Work-specific
help explains the viewed task or goal, including its driver and test settings.
The Interval, its cards and recorded changes, learning setup and the selected
Lesson Step have their own guidance. Work's Interval cards are code-linked notes;
Learning also has plain Read explanations, Code examples, Questions and Try
exercises. Cards help states the viewed Work's driver, Learning choice and whether
it uses a Plan, distinguishing walkthrough/practice and a task's Learn/Build choice.
Saved cards and checks retain their meaning after settings change. Driving and
Learning belong to each Work, not to a shared Plan. Help describes the checks still
required by a saved lesson even if the learning preference has since changed.
With Learning off it points to turning Learning on before teaching or lesson checks.
A Work setup
form uses its unsaved choices; a preview uses the viewed Work, not the active one.
Settings help follows its selected section: Work profile, Tests, Permissions or
Learning memory. It distinguishes saved settings from New Work's unsaved draft,
shows the effective test policy without losing the saved run preference, and
explains each setup step before Start work. Review, selection, learning questions,
permission rules and memory choices have local guidance. Short or ambiguous
prompts get concise general advice, not semantics guessed from their titles.
External permission prompts keep their own input and decision controls; their
guide is available in Settings → Permissions. Permissions are not a sandbox.
Unavailable or foreign profiles never borrow an unrelated current Work's settings.
Other unsupported pages show a short fallback rather than unrelated articles.
Articles live in `src/view/help/home-plans.ts`, `src/view/help/work-learn.ts` and
`src/view/help/dialogs.ts`, registered by `src/view/help/content.ts`, separate from
reader navigation. `src/view/help/dialog-context.ts` captures read-only dialog facts
without private memory observations, rule patterns or decision callbacks. Providers receive
stable topic identifiers and detached details about the displayed Plan or
Work/project/profile, including passive previews, not request authority. Article
paragraphs support Markdown emphasis, lists and inline control labels; typed
values stay literal and terminal control sequences are stripped before rendering.
Choice dialogs can supply `helpTopic`; arbitrary titles are never used as keys.
Saved task questions open their own section while the question controls have focus.
Switching Help sections keeps the frame and Close in place; only text scrolls.

## Setup and current-Work Settings

Name and Plan choice lead to the same seven dropdown profile rows as Settings.
Each setup step starts on its first control, not its action buttons. The Plan
dropdown sits beside With a plan; until that choice is selected it is disabled,
greyed out and reads `plan name`. Without an accepted Plan, Without a plan is
selected and With a plan shows its unavailable reason. Only the first linked Work
is prefilled with its Plan's name; later linked Works need distinct names.
Standalone Goal is multi-line with a dim
tip; Enter advances and Shift+Enter, Alt+Enter or Ctrl+J inserts a line.
**Start work** starts immediately through the shared conflict-only chooser, with
no separate memory-consent step. Learning On sends the Goal or a read-only setup
request. Learning Off sends a standalone Goal, begins the first eligible linked
task, or focuses the native prompt when there is no Goal. Failed activation keeps
one saved Work with a passive Reopen Work action. Cancel before saving discards
the draft. Opening/restoring existing Work remains passive. Choice dialogs show their
title only in the frame. A newly linked Plan must be open, nonempty and fully
accepted. Plan tasks are drafting, ready or accepted; their progress counts valid
acceptances, never Work completion.

The Settings link in the top header, `/pair:settings`, or `s` opens Settings
without switching conversations. The title names the viewed Work;
profile and Tests use This Work. New Work always starts with a fresh profile.
Without a Work, permissions remain editable and the memory explanation is available. Driving, Learning On/Off, the
two approaches, help, model pauses and testing preferences remain independent.
Approach is shown only with Learning On; inapplicable choices survive switching. Tests
first (TDD) effectively runs tests after each change
without overwriting the prior run preference. Work profile changes invalidate affected old requests,
including across awaited dialogs/editor checks.

Settings opens on **Sections**. Up/Down selects a section without changing
values; Right or Enter moves into its editor. Left returns to Sections from any
closed field or action. The rail stays beside the editor as its fields scroll;
narrow dialogs put the section list above the editor. An amber ▌ marks a focused
field and ▏ a focused button. Tab/Shift+Tab visits individual controls. Enter
opens a dropdown; Enter chooses the highlighted value, Esc discards it.

### Shared modal frame and navigation

All Pair dialogs use the same bounded frame and content viewport, including
Settings, setup, lists, questions, reference readers, reviews, text entry and
permission overlays. A page modal fits between Pair's header and footer. Its
outer borders and title stay stationary. A muted inset rule separates the body
from the left-aligned action buttons directly below it. The rule and buttons stay
together while the body scrolls; dropdown menus have neither.
Settings measures every section from the first render, like Help; changing sections
does not move its frame or Close. Setup and Brief/Research also reserve their known
sections. Other shared modal viewports retain their measured height as content
shrinks, until resize. Reserved blank space is not scrollable content, and anchored
dropdowns remain compact without resizing their parent.
Resize clamps the viewport, and PgUp/PgDn or the wheel reads long content without
moving focus or snapping back. Input keeps the caret visible when editing.
Native fallback dialogs use the same frame within the available terminal area.

Modal controls share row navigation: Up/Down moves between logical rows,
Left/Right chooses within a row, including wrapped choices. Controls follow the
rulebook: buttons are filled chips (quieter text until focused; chosen is blue
on blue, unavailable keeps its fill with dim text, destructive text is red), a
focused row or setting has one amber ▌, and a dialog's frame and bold title take
the page colour with a dim hint on the right. A dropdown is `[ value ▾ ]` on the
control fill, its brackets amber in focus; its open menu has an amber outline,
● for chosen and ○ for other values, the chosen value blue and the highlighted
row reversed. A multi-select menu toggles in place; Esc closes it. Tab visits
individual controls. Text fields keep editing keys; readers and review panes keep
their content-specific navigation.
Question tabs use [ ] in the page modal (Tab/Left/Right in the native tab fallback).
Navigation and scrolling alone never apply a choice or send a request.

### Text entry

Work setup, New Plan, typed answers, memory-proposal edits and permission text use the
same fields inside their dialogs, with labels in a left column (above the field
below 60 columns). A one-line field such as a name or the Home filter is
`[ text ]` on the control fill; Goal, descriptions, Other… and other longer text
use a filled box. Both turn amber in focus, and an empty field's tip stays dim
and italic even in focus. Box labels have no extra amber marker; text starts at
the rule's first column without added indentation, like Pi's prompt. Box text
wraps and the box grows to its limit; long entries scroll with the caret, with ↑/↓
on its border marking hidden rows. Shift+Enter inserts a newline, Enter submits or advances, and
Esc cancels. In forms, Tab/Shift+Tab moves between controls; arrows edit text
while a field is selected and navigate controls otherwise. List filters remain
inline search controls.

Ctrl+V pastes clipboard images into these fields as local file paths, just like
Pi's prompt (or use your configured `app.clipboard.pasteImage` binding). Images
are saved in the system temp directory and remain available after submitting
the dialog. Clipboard files and plain text are supported too; normal terminal
text paste is unchanged.

Dialog text never borrows or clears Pi's unsent chat draft, and submitting it is
not a chat message or slash command. Cancellation, stopping Pair and session
changes discard pending dialog results. Non-terminal frontends retain their own
input UI.

## Conversation, cards and native selection

Work keeps user/model messages, the cards each request left, and a one-line note
for each successful project Edit or Write. The note names the operation and file;
it doesn't expand. Open the saved comparison in **Interval → Changed files**.
Outside-project changes and failed calls aren't saved in task chat; older calls
without saved notes remain in their original Pi session.
Reads, shell/helper outputs and private thinking are not copied into this
semantic history. Activity is transient presentation, never saved or restored as
running work. Only execution-started tools count as running. Native Pi retains
its own prompt loader and retry indicators.

Live Activity in Plan, Work and Learning has six content rows between its top
and bottom rules (eight rows total). It shrinks on short terminals. A warning
uses one of the content rows rather than making the panel taller.

Activity appears at the bottom of the centre, outside collapsible panels. In a
Build chat, Cards reader or Learning page it appears **only while a request is
running at that destination**. Click the Build panel or press `d` (another free
letter when `d` is a card action) to read a clearly labelled request snapshot.
When the request ends, the live feed and its heading disappear. An unresolved
failure keeps a compact, scoped notice and its error-details shortcut, not an
idle Activity panel. The goal or task status is in its heading; actions stay on
the page bar. Plan-wide initial outlining remains visible while browsing arriving
tasks; later Plan task activity stays scoped to the selected task.

Learning puts necessary explanations beside the relevant control: **Write lesson**
prepares missing teaching/checks; disabled **Next lesson** says how many independent
checks remain. Once ready, enabled Next needs no additional reminder. Past teaching
is labelled read-only. Saved-file/editor reasons stay with **Check my changes**.
Cancelled or abandoned Try checks say that no pass was recorded; provisional feedback
never appears as a settled result. Routine waiting, ready and browsing states do not
reserve Activity rows.

Before a task starts, chat can explain a prerequisite such as accepting the Plan brief.
Completed/blocked `pair_report` handbacks and unsuccessful `pair_lesson` code
assessments may add an optional `nextSteps` list: up to three nonblank suggestions,
300 characters each, only when outcome-specific guidance is useful. They are plain
text, not buttons, permissions or automatically executed commands; alternatives
use if/or rather than pretending every option is required. They use the existing
handback/assessment turn, never an extra request just to add guidance. Failed-code
suggestions appear only after the result settles and source/guidance are revalidated.

Suggestions belong to the saved Work/context/task and relevant card. Sending the
next prompt hides them immediately, including pending/queued requests, and a later
reply without suggestions cannot revive them. New user actions also supersede them.
The original handback/result stays intact; restoring an unsuperseded saved report
shows its specific suggestions under **Follow-up** in that handback. If there
are none, there is no Follow-up section.

A failed tool pins a red warning row at its own destination, for example
`!!  read missing.txt failed    View`. Red `!!` stays on the left and **View**
stays on the right, both on a neutral background. **View** highlights its shortcut
letter in red (`v`, or `e` when `v` is in use). Only the error message between them,
including any truncation ellipsis, stays white on the shared danger-red background.
Even if the message is clipped, click **View** or press its highlighted letter in
navigation to read the full error without
switching to π. `!` also opens it; if both letters
are in use, the tab shows `! View`. In the native prompt these keys remain ordinary
characters. Long errors scroll with arrows, PgUp/PgDn,
Home/End or the mouse wheel, with the title and Close action pinned. The reader
uses Pi's native tool-title and tool-output colours on its tool-error background,
following the current theme. Output stays literal rather than being reflowed as
Markdown, preserving stack traces, line breaks and indentation; terminal controls
are stripped. Wrapped, coloured rows are cached until the output, width or theme changes.

Only the latest error for each destination stays outside the scrolling feed. A
new error replaces that warning; there is no queue of older warnings. Finishing a
request removes progress, not its unresolved failure notice or an already open
reader. Captured request details are labelled snapshots, never a stale unqualified
“Working” status. Opening π or browsing a sibling does
not dismiss an error. **Dismiss** clears it without revealing an older error;
**Close** just closes the reader. The native
transcript retains every error's output; Pair doesn't copy it into saved Work
history or use it to replay a call.

While a Plan task is drafting, click its Activity panel or press **d** to read the steps;
if a warning appears, use `!` for its details.
Once the request ends, Activity gives those rows back to the task. The status stays
in the list and title: a green tick means you accepted the saved definition.

After an interruption, **Details** (`d`) opens the saved failure without restarting
anything. In a task's Details reader, Esc and **Close** keep the notice;
**Dismiss** explicitly acknowledges it. **Try again** (`t`) starts a fresh request from the saved task or unfinished
outline, not a replay of the failed call. Accepting an otherwise ready draft leaves
the failure available to inspect. Restarting or browsing never retries, and
cancelling a session choice keeps the notice. Learning setup has its own recovery
for the saved goal and chat.

The introduction in Plan chat is empty-state text. Once the visible Plan or task
conversation contains a prompt, queued input or a saved message, the chat shows
that conversation instead, including when you browse it from a linked Work.

Saved Plan questions stay open in the centre after Submit and Accept: an index row
per question (green tick submitted, amber tick saved but not submitted, with a short
preview), and the current question's title and position, any background, the
question and its filled ○/● choices, ★ on a recommendation. A pick waiting to
be submitted shows the answer Pi last received under it. **Submit answers** stays
unavailable until every question has an answer and Pi is idle; it never queues
behind another request, and a delivered Submit acknowledges only what it carried.

Actions live in the fixed, wrapping page bar: step advance/check, task/Work
completion, learning/card tools and Manage. Plan and Settings are in the header; Esc goes back. Unavailable
actions are dim and have no mouse target or active shortcut. Previous/Next card
remain visible and dim at collection boundaries. Plan's bar offers Edit plan,
New task, Change order, New work and Manage Plan; Accept and View brief
remain in the centre's brief block.

The live feed opens/closes with the prompt's 100 ms row animation and disappears
when idle, leaving no empty rules. It reserves up to six feed rows, constrained
by terminal height; a live warning borrows a feed row. At settlement only a compact
unresolved failure notice may remain, without an Activity heading or feed.
Messages wrap to at most two rows, and older public events
fade as new ones arrive. Working, generic Thinking, concise public replies
and concrete tool labels join one chronological feed, rather than replacing a
single status row. Tool names and available arguments use Pi-style wording, such as
`read src/app/session.ts:1-24`, `bash npm test`, and
`grep /MANAGE|TALK/ in src/view/shell/view.ts limit 10`, not “preparing a tool”.
Generated arguments and execution update the same entry. Streamed text updates its
entry instead of appending every token. Bursts enter the bounded display queue one
at a time (140 ms apart); execution, permission checks and result delivery are never
delayed. Fully scrolled-out messages are discarded, not replayed after answering
a question, resizing or returning to the same request. Stopping discards any
unshown display backlog. Wrapped continuation rows
are indented by two extra columns and share the message's colour and fading, rather
than dimming independently. Read labels shorten paths inside the project and
include requested line ranges; outside-project absolute paths stay absolute.
The session-local trail is bounded to 24 public events, not tool output or private
reasoning. It neither adds conversation entries nor changes request/permission
authority. Activity is separate from the conversation and resizes its viewport
as it grows or closes. At the tail, the last chat row follows that height
change; after an explicit wheel/page scroll, the message and row being read stay
anchored instead. Returned space can reveal later rows without moving that anchor.
Footer controls keep hit targets aligned with their displayed rows after wrapping;
inline Plan approval stays with the brief.

File-change rows in chat have no disclosure action. Moving the message cursor
onto one keeps its status glyph visible to the right; copying includes the label,
not the cursor or glyph. Native Pi selection keeps to the part of the screen it
starts in: each lane (a conversation, a Learning card, its card list,
a Plan's content) and, while one is open, only the dialog's text. A drag,
double click (word) or triple click (line) copies that part's text without
painted rails, box frames, fold controls or the parts beside it. Edge dragging
scrolls that part, not the fixed footer or prompt. Automatically folded chat has
no hidden selectable content; opening a narrow chat reader keeps controls out of
its copy source.

The main Work conversation uses measured message heights and a bounded paint
cache, assembling viewport rows plus warming nearby messages rather than
flattening the whole conversation on every scroll. Repeated reads of the same
Work/context also share one projection during each synchronous drawing pass;
the next pass reads fresh saved state. Fast wheel bursts accumulate their deltas
without depending on how often a frame is painted. It preserves message focus,
reading position and follow-end. Initial layout and width changes still measure
content; native selection builds its complete clean copy source on demand and
reuses it across drag frames. This does not unload saved history or change the
Plan, Learning or card-conversation layouts.

While typing, unchanged underlay frames are reused. Saved workspace content,
geometry/theme and visible navigation invalidate presentation; that cache grants
no request, source or permission authority.

On the supported fullscreen Pi layout, the native transcript stops rendering
while Pair covers it. Its messages and session updates remain live; the prompt,
loader and status still render normally. π, Pair Off and native dialogs restore
current native content. This saves hidden rendering, not transcript memory or
Pair's own conversation/storage work. Unknown native layouts retain normal
rendering; this adapter must be checked against supported Pi releases.

### Cards

What Pair leaves on the code in Work is a card, named as in Learning: **Code**
(an explanation, done once read), **You write** (guidance, done when you mark it
or its check passes) and **Change** (what the model changed, done once read). A
build task (or a goal-only Build Work) keeps its conversation in the centre and
the **Interval** on the right under either driver. Below the pager, **Changed files**
occupies the upper half and **Cards (N)** the lower half. Each list scrolls independently
and shows an empty message when the chosen interval has no entries. Card titles are newest first. Cards are also shown once per request in
the conversation, with done/to-do marks and a control that opens the first of
them. Narrow pages fold the side panel instead of replacing the centre.

A click on a card's title (or Enter on it), the **Cards** band's heading, or
**See cards** (`o`) on the page bar opens the **Cards reader** on that card (the
band's heading and the bar open the interval's newest). The reader has no task
list: numbered titles sit beside the card, with its immutable saved code in a
filename-titled border, under one **Cards** heading that ends in `<` `>`. The
right panel is the chosen card's own chat (`]` folds it, separately from the
Interval), with any live Activity below. ↑↓ and `<`/`>` choose a card without wrapping;
→ moves into its chat and ← back. What you write there goes to that card and its
reply stays in that card's chat, out of the Work chat, even if it waits behind a
running request while you browse elsewhere. One Back (Esc), from the titles or
the chat, returns to exactly where the reader was opened: the same interval, row,
scroll and folds, not the last card read. PgUp/PgDn scrolls the card; the editor can
highlight its lines. Reading a current-context card marks it read.

Only a card linked to a file offers **Edit file** (Enter); the reader itself needs
no file, so lessons and references can share it later. You write cards have
**Check my changes** (`c`) and **Mark done** (or Reopen); reading one never marks it
done. Checking stays visible but unavailable when the editor cannot confirm unsaved
buffers, with a configure, reconnect or update explanation beside the action.
It re-enables with buffer-state support; reading saved files is not a fallback.
Enter without a connected editor explains how to connect one instead of silently
doing nothing.

Cards are Work-owned. Cards, immutable snapshots,
revisions, reports and semantic dialogue remain readable without the old native
Pi file. Available native tool activity restores only its display Work/context
provenance. Restore stays stopped: no live Run, queue, source read proof, execution
grant or provisional assessment resumes. Explicit activation and a fresh request
are required. Opening source/highlights is not a check or permission decision.

### Review changes

As each guarded model edit finishes saving, the Interval updates its file list while
the model continues working (**Changes in progress.** under its position). These
in-progress snapshots are available without waiting for a handback, moving focus,
opening an editor preview or sending a request. The same interval becomes the
handback when the request finishes; review receipts are still saved at settlement,
not after every edit. From the conversation, Right enters the Interval and Left
returns to the conversation. Returning to the panel remembers its selected control;
otherwise it starts at the first file, or the first card. Neither driver has a
**Review changes** / **View changes** button: both review in the Interval, and a
page too narrow for it opens the bounded review reader from `]`.
One interval is shown at a time, initially the latest, under its position and
pager (`2/3  <  >`). Both arrows stay visible, dimmed where there is no neighbour.
`<` / `>` (or a click on an available arrow) switch intervals without
wrapping; switching replaces both lists and keeps each interval's marks. A new
interval arriving while you read an older one leaves your choice alone. These
actions never start a model request. The handback's summary, checks and commit
suggestion stay in the conversation, which points to **Changed files**.

A file row starts with a yellow `+` for added, `~` for modified, or **Unavailable**
if the snapshot is missing. The path and recorded line counts follow. An amber left bar and a filled row show keyboard focus;
selection alone does not open or mark a file. Up/Down visits the interval's files,
then its cards. PgUp/PgDn scrolls the focused area. A clipped path is shown in
full below its row. `/` filters by path or reason, `u` filters to files not yet
viewed, and `j` selects the next such file in the panel.

**Enter or a click opens one diff for that file.** Both ends are frozen: the
first recorded version for this Work goal or task and the result at the selected
interval. For example, if the file changed in intervals 1 and 3, opening it in
interval 3 compares the original version with the interval 3 result. Interval 2
doesn't list the file unless it changed there. No endpoint comes from today's
checkout. The row gets a green ✓ when the editor shows the diff or Pair displays
it locally, not when a write is approved. The tick belongs to that interval and
comparison for this session. It never gates another prompt or task completion.

Escape closes the preview. Enter on another file replaces it; moving the cursor
alone does not. Without a working editor, Pair uses its scrollable viewer; `v`
opens that viewer directly. A live update can change a row, but not the diff
you already opened. Closing a preview retires only the editor tab Pair owns.
`[` and `]` remain panel controls. From navigation, click the violet tab or use
`p`, `w` or `π` (Alt+P) to open its marked conversation. The notice below
Settings names the destination; `r` opens that notice directly.

The local viewer shows the filename once, with old/new line-number gutters,
addition/removal signs and wrapped source instead of raw `---`/`+++`/`@@` headers.
The viewer caches diff text and wrapped, coloured rows for the open snapshot,
width and theme. Large comparisons use a clearly labelled, exact full-file replacement
rather than an expensive minimal-diff search; neither side is truncated. Sidebar
paints reuse frozen review data and share one fresh workspace read per synchronous
UI pass. Opening a review and making a fresh request still validate current evidence independently;
these presentation caches never grant permission or reuse mutation authority.

Changes can show diffs only for project files. If a request also edited a file
outside the project (even through a symlink), the review says that some changes
aren’t shown. Project diffs remain available. The saved review records the
omission, not the external path or its contents.

The stored edit records keep their original per-write comparisons and approval
evidence. The Interval diff and its viewed tick are for browsing only: neither
rewrites those records, accepts a task, applies changes, commits code nor grants
permission to another write.

Follow-ups use Pi's native prompt. There are no generic **Continue**, **More** or
overview **Continue task** buttons; **Begin task** (`b`) stays explicit. Review snapshots
remain available, but neither review marks nor a blocker acknowledgement gate a
follow-up. You can ask about progress in the conversation.

A blocked report adds a short inline chat warning. A native follow-up clears the
active warning without rewriting the report or claiming the obstacle was resolved.
A later blocked report warns again. There is no **Mark blocker resolved** action.

Coverage is the **recorded Work/context evidence**, not all Git changes. At request
settlement, Pair saves exact before/after snapshots alongside the Work in the private
workspace file. Handbacks and unfinished batches remain reviewable after reload or
reopening the Work in another session. Each goal or task works in intervals: the first
edit or new Work card opens one, and the next implemented or blocked handback closes it,
even when nothing changed. A new card's place in its interval is saved as the card is
made, so an interval holding only cards survives a restart and is listed with the
others. Cards made before intervals recorded their cards appear on an **earlier**
page first; they are never guessed into an interval. Chat alone opens nothing, and revising a card
leaves it in the interval where it was made. In the underlying records, contiguous
model edits may combine; versions separated by your own edits or a handback boundary
stay separate. The Interval reader uses their endpoints for its single file diff.
Changed-since warnings compare the current file without replacing the recorded text.
If the current file is missing, Pair says so and opens the recorded comparison
locally; it never invents a file or rebuilds an older diff from today's checkout.
Restoring snapshots preserves matching apply-time review evidence, but restores no
request, source-read proof, write grant or session-local viewed tick.

Older handbacks whose snapshots were already lost cannot be reconstructed safely.
Reported files with missing snapshots stay listed with a reason and cannot be marked
reviewed; an empty old report without saved coverage is unknown, not proof that nothing
changed. The inventory may exceed 64 comparisons or 900 KiB in aggregate: only the
selected comparison is sent, retaining the bridge's per-payload and 256 KiB-per-side
limits. Saved snapshot text has an 8 MiB budget per handback; omitted content retains
its file row and an explicit reason. Deleting the owning Work deletes its snapshots.
Folder grouping, pinned comparisons and cross-session viewed ticks are not implemented.

## Independent endpoints and footer controls

The task chat shows one ordered handback: the model's finished/blocked assessment,
a short Review summary, a one-line pointer to Changes, reported checks (including
failures or checks not run and their reasons), then the suggested commit subject
on a single final line. The complete commit message and file metadata stay saved;
file lists and recorded comparisons belong to Changes, not a duplicate chat list.
The assessment says **I’ve finished the work on this task. It’s ready for your
review.** or **I couldn’t finish this task.** Neither completes a task, Work or Plan.

The report still records implementation **complete** (`implemented`) or
**incomplete** (`blocked`). A new completed report requires a ready-to-use commit
message; incomplete reports cannot supply one. Neither makes a Git commit,
accepts a task, finishes learning or closes a Plan. A saved implemented report
for the same Work/task keeps explicit user acceptance available after idle
followups.

| State | Available implementation actions, subject to current eligibility |
| --- | --- |
| Not started | Begin task (`b`) and passive task/Plan navigation; the top button and page bar share the same action, and short chat guidance also invites a first prompt. |
| Active/queued/settling | Inspect available changes and cards, navigate and type (a prompt waits for its turn); Start, apply and send stay greyed; no completion/revocation halfway through an executing effect. |
| Model-driving checkpoint, abort or blocker | Write a follow-up and inspect changes. An idle turn is not a handback. |
| You-driving work started and idle | Check my changes when guidance is present, native follow-up, available review, explicit finish. |
| Implemented handback | Inspect the Interval's files and cards, write a follow-up, or choose explicit **Complete task** (`c`) or **Finish Work** (`f`) for taskless Work. Complete asks only if steps are unread; Finish asks only if tasks remain open. |
| Task accepted | Review available changes, explicit Reopen task; after the last task, **Finish Work** (`f`) is available on the page bar. Learning remains separate. |
| Work finished | Explicit Reopen Work before implementation. Learning may continue when enabled. |

**Complete task** and **Reopen task** change only the current Work's completion.
They neither revise the Plan nor cancel another Work's requests. Reopen task works
while the Plan is finished. A revised Plan definition does not undo a Work's
completion; incomplete tasks need Accept again for the changed definition. Plan
progress is independent: `3/5 accepted`, or `all 5 accepted`.

**Manage Work → Leave** takes you Home and keeps the Work saved and open (or
finished if already finished). Manage has no Pause, Resume or Detach action.
Plan definition approval, Work-local task completion, Work lifecycle, personal
path position and finishing a Plan are distinct. After every outlined or linked
task is complete, **Finish Work** appears on the task page bar;
it is never automatic or hidden only in Manage. Taskless Work uses Finish Work
as its only acceptance. Finish asks only if tasks remain open.

**Finish Work** saves that Work as finished first. The optional **Finish anything
else?** dialog then offers separate multi-select choices for the Plan and other
unfinished Works, named without technical ids or status jargon, with a final
Finish/Cancel row. Selected Works with open tasks get one additional confirmation
naming those tasks. Unselected Works stay unchanged and no task becomes complete.
Cancel or a stale/failed later choice keeps the original Work finished. Reopening
a Work retains all its completed tasks. Finishing a Plan directly leaves its
Works able to carry on when eligible; no old request or write grant is revived.
Plan deletion names all attached blocking Works.

## Learning and explicit advancement

**Guided walkthrough** uses small explanation cards, code examples and source
highlights without knowledge probes, quizzes or required exercises. **Guided
practice** uses the same cards plus actual reasoning, questions, exercises and
feedback. Both work under either driver; teaching never implements source. Pure
conceptual steps need no editor, code card or test. The Approach help sentence
follows keyboard focus without changing the selection; leaving the row restores
the selected option's description. Learning is part of the Work task layout.

A path saves its origin approach. Assessed steps require actual user reasoning;
a reading-only walkthrough may have no evidence ids. Discussion, help and model
output never advance it or establish mastery. Off preserves the path and results
without teaching/assessment actions; changing settings does not rewrite an
unfinished checked step as unchecked reading.

- Walkthrough reading waits for taught content and explicit **Next**.
  Reading never counts as understanding evidence.
- **Answer question** opens a modal with stable, once-shuffled opaque choices,
  with no recommendation or visible key. **Submit answer** records one attempt
  and finishes the step; the result and feedback stay on the question card while
  Pair requests the next step's cards. Escape discards an unsubmitted choice.
  Incorrect feedback asks for diagnosis/repair, not a retry or mastery claim.
- Code practice links a real guidance card and source baseline. **Check my
  changes** captures saved source/editor state. A model result is provisional
  until settlement; a pass waits for explicit **Next**, which checks source,
  guidance, scope and editor again. Failure, cancellation, dismissal or changed
  evidence never unlocks it. Original card code remains immutable.
- Code authorship stays unknown. Model delivery is not a learner achievement.

Existing journey, question and source-settlement engines are retained inside
Work. See [Work learning](work-learning.md).

## Plan details and additions

Task text, saved questions, **Research** and **Implementation brief** stay
separate. Tab/click expands each section independently; Enter on a section does
not approve, expand or implement. Only the brief shows queued/building status
during approval; research remains readable. Missing brief means pending
approval, not missing research. Task Waves stop at saved drafts. Approving
another task while one is being approved queues it; it starts once the first is
saved, and is refused only if its own text changed while it waited.

The Plan/task layout always has a task list on the left and selected content in
the centre: task text, saved questions, brief/inline approval, then linked Works
with their Work-local status. Each paragraph remains a selectable stop. New
paragraphs in later revisions get a light green band; approving clears it. The
open task keeps a grey list bar while focus is elsewhere and an amber bar when
selected. Plan chat opens by default wherever the width budget fits; its folded
rail keeps the dotted divider and `]` without a label.

Questions follow the task text rather than a pinned overview or Next card.
**Answer questions** walks every open question in turn; answers save individually,
Esc preserves them, and only finishing the set sends the combined answers to Pair.
The brief's inline approval remains explicit. Activity alone stays fixed at the
centre's bottom. Task-specific prompts retain their scope; **Edit plan** starts a
Plan-wide editing destination rather than resetting a remembered tab implicitly.

A live model question can open automatically when it is the first public content
in the current turn, without replacing another dialog or stealing the editor's
draft. If the model explained something first, the explanation stays readable and
the question appears once in amber in the conversation, with **Press ? to answer**.
Use `?` from navigation or an empty composer, or open the question by clicking it.
A draft's question-mark punctuation stays native editor input. The answer dialog
hides only its pending conversation copy and has one title; the saved question and
answer remain in history. Answer choices stay above Submit and Cancel. If the
question and its background overflow, focus starts in the text: ↑/↓, PgUp/PgDn
or the wheel scroll it without moving the choices. Tab moves to the answers;
Shift+Tab from an answer returns to the text. When the text fits, the first (or
previously picked) answer has focus immediately. Focus alone never picks it.
The Activity feed closes while an answer is pending.
Earlier turns' explanations do not suppress a later question-first dialog.

A used open Plan can revise its existing task definitions for every linked Work.
The Plan names the affected Works; a different task needs a disclosed impact and
an explicit decision before it changes. Recorded answers, task IDs, completed
tasks and Work-local history stay intact. **Change order** previews the numbered task list; select a task, use **Move up** or
**Move down**, then **Save order** (or **Cancel**). Saving changes only the sequence, preserving acceptance and started contexts; a model may reorder a used
Plan only in an explicit Plan-level reorder request, not a task discussion. Every
linked Work follows the new sequence immediately. An eligible later task can be
started deliberately after an out-of-order warning, without completing earlier
tasks. Only changed accepted definitions need
**Accept** again; running or queued requests bound to the old Plan revision stop.
Linked Work rows and **Create new work** reuse the normal setup with an independent
profile, whether first or additional. That action is not implementation and consumes no Plan.

On unused or used Plans, **New task** saves unaccepted drafts at the end, or
**Manage Plan → Place new task** chooses an existing task to insert them before, through the guarded
`pair_add_tasks` operation; explicit Work-conversation addition requests use the
same coordinator. Clarify questions and prepare text/brief on the Plan, then
**Accept** each ready task. Before saving into a linked or closed Plan, a
Cancel-first decision lists all affected Works (including finished siblings)
and says when only the closed Plan reopens. No links on an open Plan need no
shared-impact decision. Neither saving nor accepting starts Work.

The frozen payload and placement, exact link set, Plan revision, original and target owner,
source/editor/input receipt and cancellation are rechecked after waits and at
publication. Existing tasks/goal and every Work remain unchanged. Nothing starts,
selects added tasks, expands an old grant or retries a refused/committed batch.
Unused Plans retain normal drafting/approval. See [Shared additions](shared-append.md).

## Reviewed memory and deletion

**Settings → Learning memory** explains the feature, with no enable/disable,
browse, search or management controls. Memory is used automatically with Learning
On, including for stores with a legacy Off value; existing notes are retained.
Either-driver teaching can propose actual local
reasoning, a submitted question or eligible settled learner-code evidence. Reject
is first; edits return to full review; explicit Save alone writes globally.
Model/unknown code, provisional checks and sibling evidence cannot qualify.
Assistance defaults unknown, not independent.

Recall is one exact grounded concept/context per request, at most six dated,
untrusted observations, preferring the current project's matching evidence.
Reviewed observations include a project name and live in the shared global SQLite
database. Recall cannot substitute for current reasoning, code checks
or permission. Forget and preference/content changes invalidate stale recall
and proposals; reviewed Save cannot refresh an old request. See
[Learning memory](learning-memory.md).

Deleting a Plan is refused while any Work is linked, including finished Work;
the refusal names those Works. They must be deleted separately first. Work deletion
removes all its Pair-owned task progress, conversations, paths, cards, evidence and
review snapshots, never its Plan, other Works, source, native sessions or global
memory. Forget is separate. Recheck idleness/current relationships after confirmation.
