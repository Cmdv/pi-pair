# Work UI and explicit action policy

Work and Plans are independent records. Learning is an optional panel of each
Work, under either driver. This guide describes the implemented UI; see
[acceptance](acceptance.md) for automated evidence and separately pending live
walkthroughs, not a promise of native editor acceptance.

## Collections, details and ownership

Home offers **Plans** and **Work**. Work collections group Open and Finished;
Plans retain Open and Closed. Plans show canonical task/accepted totals once and
the number of linked Works, including finished siblings. Each Work collection row
uses one line for its title, learning badge and **Plan: <title>** or **No plan**.
Open/Finished appears only in section headings; paused Work keeps a **Paused**
label. Long titles and secondary details truncate before **This session** does.
Search follows current titles and relationships, not technical identity prefixes.
Rows retain UUID-based focus. On Home each
group's rows sit two columns in from its heading, a blank line parts the groups,
and dates end where the heading's rule ends.

**All / Open / Finished** filters reuse Options' labelled, underlined setting
rows, with counts; paused Work belongs to Open. The secondary **Learning: Any /
On / Off** filter uses the saved Learning switch and combines with lifecycle and
text search. Up/Down moves between filter rows and results; Left/Right moves
between choices, even when wrapped; Enter applies. The selected choice has a blue
check/underline and keyboard focus an amber underline. Moving focus alone changes
nothing. Filters have no numbered shortcuts. Explain and Checked share the **Learning** badge; Off with
a path shows **Learning paused** and is included under Off. Ordinary Off Work is
unbadged. Rows omit driver/profile details; those remain in Work Options.
**This session** uses bold accent colour, distinct from keyboard focus. Clicking
or pressing Enter on the main row opens details without starting execution.

Opening another Plan or Work never starts a model turn. In a session that owns
nothing yet it opens in place; otherwise it opens in a new Pi session, and is
refused while busy. There is no read-only preview of another Work. Back retains
the collection query and stable row focus. Refresh/deletion cannot turn an Enter
intended for a removed row into activation of a replacement.

Linked Work has a task overview and task conversations. Opening a task is also
passive; a first prompt/Begin is separate. The **Learning** footer panel and
**Conversation** return share the Work, profile and scoped history. There is no
standalone Learn creation/list door. Learning context selection starts no turn.

## Setup and current-Work Options

Title, intent and optional Plan lead to one editable Work profile and up to three
learning goals. Bounded local suggestions are editable drafts, not assessment or
a hidden model request. **Create Work** saves setup; the first prompt starts work.
A linked Plan must be open, nonempty and fully approved/done.

Options shows the current Work's saved profile directly, for inspection or
mid-Work changes. There is no future-profile-defaults editor; new Work setup
always asks for its profile and ignores legacy saved defaults. Without current
Work, only permissions and memory are editable. Driving, Learning On/Off, the
two approaches, help, model pauses and testing preferences remain independent.
Hidden choices survive switching. TDD effectively runs tests after each change
without overwriting the prior run preference. Work profile changes invalidate affected old requests,
including across awaited dialogs/editor checks. A one-text-row yellow gutter marks
the focused Options setting; buttons use only a yellow focus border, without an
extra gutter. Up/Down skips adjacent buttons and moves to the next row or section;
Left/Right moves the yellow border between buttons, keeping the others normal.
Enter/Space selects. Tab/Shift+Tab still visits individual controls.

### Shared modal frame and navigation

All Pair dialogs use the same bounded frame and content viewport, including
Options, setup, lists, questions, reference readers, reviews, text entry and
permission overlays. A page modal fits between Pair's header and footer. Its
outer borders/title and pinned footer stay stationary; only the body scrolls.
Resize clamps the viewport, and PgUp/PgDn or the wheel reads long content without
moving focus or snapping back. Input keeps the caret visible when editing.
Native fallback dialogs use the same frame within the available terminal area.

Modal controls share row navigation: Up/Down moves between logical rows,
Left/Right chooses within a row, including wrapped choices. A setting has one
yellow label marker; bordered actions have only the focused yellow outline,
with normal sibling borders. Tab visits individual controls. Text fields keep
editing keys; readers and review panes keep their content-specific navigation.
Question tabs use [ ] in the page modal (Tab/Left/Right in the native tab fallback).
Navigation and scrolling alone never apply a choice or send a request.

### Text entry

Work setup, New Plan, typed answers, memory edits and permission text use the
same labelled, prompt-style bordered fields inside their dialogs. Text wraps and
the field grows; long entries scroll with the caret instead of becoming a
single-line input. Shift+Enter inserts a newline, Enter submits or advances, and
Esc cancels. In forms, Tab/Shift+Tab moves between controls; arrows edit text
while a field is selected and navigate controls otherwise. List filters remain
inline search controls.

Dialog text never borrows or clears Pi's unsent chat draft, and submitting it is
not a chat message or slash command. Cancellation, stopping Pair and session
changes discard pending dialog results. Non-terminal frontends retain their own
input UI.

## Conversation, cards and native selection

Work keeps user/model messages, the cards each request left and completed edit/write activity.
Reads, shell/helper outputs and private thinking are not copied into this
semantic history. One temporary activity row follows the owning visible request;
it is never saved or restored as a running spinner. Only execution-started tools
count as running. Native Pi retains its prompt loader and retry indicators.

File-change rows expand in place with Enter/Tab or a click; source paths remain
recognisable terminal links. Expanded writes and edit replacements use Pi's
filename-based syntax colours, with red `−` and green `+` edit markers. Unknown
file types stay plain, and copying omits the colour codes. Native Pi selection keeps to the part of the
screen it starts in: each lane (a conversation, a Learning card, its card list,
a Plan's content) and, while one is open, only the dialog's text. A drag,
double click (word) or triple click (line) copies that part's text without
painted rails, box frames, fold controls or the parts beside it. Edge dragging
scrolls that part, not the fixed footer or prompt. Narrow Plan/task pages stack
controls and conversation without copying controls as dialogue.

The main Work conversation uses measured message heights and a bounded paint
cache, assembling viewport rows plus warming nearby messages rather than
flattening the whole conversation on every scroll. It preserves message focus,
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

### Work cards

What Pair leaves on the code in Work is a card, named as in Learning: **Code**
(an explanation, done once read), **You write** (guidance, done when you mark it
or its check passes) and **Change** (what the model changed, done once read). A
Work task page keeps its conversation on the left and a panel behind a red `]`
on the right. With **Model drives**, **Changes** occupies the upper section and
compact **Cards** groups stay below, with their own scrolling space. Empty Cards
shrinks to its heading. While the model is working, live activity stays in the
conversation without a duplicate Now dock. The Cards divider and the idle
conversation's Now divider have independent heights; both use the same muted horizontal dash pattern. Terminal
font/cell proportions still determine their physical match to the vertical dashes.

With **You drive**, the full Cards panel retains one item per request, newest
first, a blank line between items, then **Earlier cards** for cards from before
requests were grouped. Each item is built like a message: a header saying what is left
(`● 2 to do`, or `✓ All done`) with the request's time, then a tinted body with
the prompt (two lines at most) and one pip per card (`■` done, `□` to do) with
`1 of 3 done`. The header is yellow while any card is still to do and green once
all are done, and the item keeps that colour folded to the rail at the right
edge. The panel is open beside the conversation where both fit and in its place
on narrow pages; `]` opens or folds it until you leave Pair or `/reload`. In the
conversation each request shows its cards once, as one grey box whose marks say
which are done (green `✓`) or still to do (yellow `•`); a click or Enter opens them.

`→` moves from the conversation into the panel and `←` back; Enter opens an
item. Its cards then read like a Learning step: the card list (`[` folds it),
the open card (its saved code under it, PgUp/PgDn scroll it, the editor
highlights its lines) and the card's own conversation (`]`). ↑↓ in the list and
`<` `>` move between cards, opening a card marks it read, Enter edits its file
and Esc goes back to the task's conversation. A prompt typed while a card is
open asks about that card and its reply stays with it; it never changes code.
You write cards have **Check my changes** and **Mark done** (or Reopen).

Cards are Work-owned. Cards, immutable snapshots,
revisions, reports and semantic dialogue remain readable without the old native
Pi file. Available native tool activity restores only its display Work/context
provenance. Restore stays stopped: no live Run, queue, source read proof, execution
grant or provisional assessment resumes. Explicit activation and a fresh request
are required. Opening source/highlights is not a check or permission decision.

### Review changes

After a model handback, **Changes** shows the latest handback's files without moving
focus, opening an editor preview or sending a request. From the conversation, Right enters the Changes/Cards panel and Left
returns to the conversation. Returning to the panel remembers its selected control;
otherwise it starts at the first file. Model-driven Work has no duplicate **Review
changes** / **View changes** button or shortcut in Now.
Only one handback is shown at a time, initially the latest. Its description starts
as one bold title line, without a Handback label or aggregate file-count row. Click
or Enter on the title expands/collapses the rest of the description as plain text;
only the first line is bold. Tab toggles it from anywhere in Changes, including a
file row, filter or local diff reader, and brings the title into view without
changing the selected file or open diff. The title remains above the local reader.
This never hides the file list. Individual files retain their review status. `<` / `>` and the visible Older / Newer controls switch
handbacks without wrapping. Switching replaces the file list and keeps each
handback's marks. Reopening Changes restores its selected handback. These actions
never start a model request. On a narrow
terminal the panel takes the conversation's place and Cards follows Changes.
The user-driven layout retains the bordered review navigator and its
Older / Handbacks / Newer controls.
A completed or blocked report closes a batch; pauses without a report keep
collecting changes for the next handback. User-driven Work retains **View changes**
before handback and **Review changes** afterwards because it uses the modal navigator.

An amber left bar and warm row fill mark keyboard focus. Compact file rows pair
an unambiguous filename with **Reviewed**, **Needs review** or **Unavailable** on
the right. Up/Down visits handbacks, file rows and individual Cards in reading
order; PgUp/PgDn scrolls the focused area. The selected row's full path, reason
and warnings sit directly below it, so details remain reachable in long lists,
without a separate details-focus mode. `/` filters paths/reasons and `u` shows only files with unreviewed comparisons.

Selecting a file does not open its diff. **Enter opens the selected recorded
comparison**, keeping focus in Pair so Enter and `r` remain available. If another
comparison is open, one Enter retires it and opens the selected one. Enter on the
already open comparison does nothing; Escape closes it. Without a working editor
it uses Pair's scrollable viewer; `v` always uses this local viewer.
`[` cycles comparisons for the same file; `]` folds the panel, including from
inside Changes. Moving the selection alone does not replace or close the open
comparison, and no separate “Open: …” banner is shown. `r` reviews the open
comparison and closes it, even if a different file is highlighted. With no
diff open, `r` marks the selected comparison directly. Switching handbacks closes the old preview. Escape
otherwise clears an active filter, collapses an expanded description, or leaves
the panel for the conversation; it never collapses the file list. Closing/hiding review
retires only its owned editor preview, including late replies. The user-driven modal
retains selection previews, `[` / `]` comparison switching and Enter-to-focus,
but also uses `r` instead of Space.

The local viewer caches diff text and wrapped, coloured rows for the open snapshot,
width and theme. Large comparisons use a clearly labelled, exact full-file replacement
rather than an expensive minimal-diff search; neither side is truncated. Sidebar
paints reuse frozen review data and share one fresh workspace read per synchronous
UI pass. Opening a review and Continue still validate current evidence independently;
these presentation caches never grant permission or reuse mutation authority.

Cards includes a compact explanation: notes and guidance on your code. Its divider
and Now use short horizontal dashes, paired with shorter vertical segments to
account for tall terminal cells; exact proportions remain font-dependent.

Both review routes use the same **Reviewed** label:

- An explicit displayed-diff approval carries forward after the guarded write
  succeeds with the exact approved result. Every effective write contributing to
  a merged comparison must be covered. A rule, ordinary permission approval or
  YOLO alone is not a review; failed/stale writes earn no credit.
- `r` marks an available recorded comparison **Reviewed** without requiring an
  editor preview. In the sidebar it reviews and closes the open comparison, or
  marks the selected list item when no diff is open. The user-driven modal retains
  its review toggle on the selected comparison. Space is left to Emacs's leader.
  `n` selects the next unreviewed comparison. These manual marks survive reopening within the same session and
  belong to exact snapshots, not just a path. They cannot erase an apply-time review.

New comparisons without matching evidence remain unreviewed. Opening a file never
marks it reviewed. Neither route accepts a task, applies changes, commits code or
grants permission to another write.

Linked task conversations retain **Continue**; standalone Work omits it and offers
**More** before **Finish work** after implementation is handed back. **More** focuses
the prompt, keeping any unsent draft; it sends nothing and does not finish Work.
You can write a follow-up there instead of sending a generic Continue request.

**Continue** warns when any file in the latest handback has unreviewed comparisons,
or its snapshot coverage is unknown. Choose **Review changes**, **Continue anyway**,
or **Cancel**. This is a soft warning, not an acceptance gate; overriding it does
not mark files reviewed. A known handback with no file changes needs no warning.
The former **Check progress** button (a new read-only model request) is removed;
you can still ask the model to inspect progress in the conversation.

Coverage is the **recorded Work/context evidence**, not all Git changes. At request
settlement, Pair saves exact before/after snapshots alongside the Work in the private
workspace file. Handbacks and unfinished batches remain reviewable after reload or
reopening the Work in another session. Continuous model versions within one handback
may combine; versions separated by your own edits or a handback boundary stay separate.
Changed-since warnings compare the current file without replacing the recorded text.
Restoring snapshots preserves matching apply-time review evidence, but restores no
request, source-read proof, write grant or session-local manual review marks.

Older handbacks whose snapshots were already lost cannot be reconstructed safely.
Reported files with missing snapshots stay listed with a reason and cannot be marked
reviewed; an empty old report without saved coverage is unknown, not proof that nothing
changed. The inventory may exceed 64 comparisons or 900 KiB in aggregate: only the
selected comparison is sent, retaining the bridge's per-payload and 256 KiB-per-side
limits. Saved snapshot text has an 8 MiB budget per handback; omitted content retains
its file row and an explicit reason. Deleting the owning Work deletes its snapshots.
Folder grouping, pinned comparisons and cross-session manual review marks are not implemented.

## Independent endpoints and footer controls

A completed handback opens with **Ready for your review.**; a blocked one says
**Work is blocked.** These describe this delivery, not completion of the whole
Work or Plan. Summary, Checks, Changes and Commit message share one content
column and consistent section spacing. Changed files are a bulleted list with
bold paths and hanging continuation lines, so long descriptions stay aligned.
Markdown formatting and copyable commit text are preserved, including for older
saved handbacks.

The report still records implementation **complete** (`implemented`) or
**incomplete** (`blocked`). A new completed report requires a ready-to-use commit
message; incomplete reports cannot supply one. Neither makes a Git commit,
accepts a task, finishes learning or closes a Plan. A saved implemented report
for the same Work/task keeps explicit user acceptance available after idle
followups.

| State | Available implementation actions, subject to current eligibility |
| --- | --- |
| Not started | Write first prompt; passive task/Plan navigation. |
| Active/queued/settling | Inspect available changes and navigate; no completion/revocation halfway through an executing effect. |
| Model-driving checkpoint, abort or blocker | Continue for linked tasks, or write a follow-up; inspect changes. A small pause is not handback. |
| You-driving work started and idle | Check my changes when guidance is present, Continue for linked tasks, available review, explicit finish. |
| Implemented handback | Inspect Changes in the sidebar (Review changes in user-driven Work), Continue for linked tasks with the latest-handback warning when needed, and explicit Mark task complete (linked) or Finish work (standalone). |
| Task accepted | Review available changes, explicit Reopen task; learning remains separate. |
| Work paused/finished or Plan closed | Appropriate explicit Resume/Reopen control, not revived old authority. |

The overview exposes separate Work pause/finish and relationship controls.
Canonical task acceptance, Work lifecycle, personal path position and Plan
closure are distinct. Completing every task does not close the Plan. Work/path
finish can offer a separate skip-first **Close Plan** disclosure, including
unfinished tasks and sibling impact. Skipping/cancelling changes nothing.
Reopening a task or Work does not implicitly reopen a closed Plan. Closed Plans
block linked implementation until explicit reopen and a fresh eligible request;
learning is allowed for its own eligible open/finished Work.

## Learning and explicit advancement

**Explain as we go** offers relevant explanations and optional practice without
mandatory probes or gates. **Teach, practise and check** uses actual reasoning,
small teaching and explicit assessment. Both work under either driver; teaching
never implements source. Pure conceptual steps need no editor, code card or test.

A path saves its origin approach and actual evidence. Discussion, help and model
output never advance it or establish mastery. Off preserves the path and results
without teaching/assessment actions; changing settings does not rewrite an
unfinished checked step as unchecked reading.

- Optional Explain reading waits for taught content and explicit **Next**.
  Checked learning cannot use unchecked reading as understanding evidence.
- A question card shows stable, once-shuffled opaque choices with no
  recommendation or visible key. **Submit answer** records one attempt; feedback
  stays until separate **Continue**, after either outcome. Incorrect feedback
  asks for diagnosis/repair, not a retry or mastery claim.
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

On the Plan page each task card shows its whole name (up to two lines) and one
status line that counts its questions, in amber with no glyph: `2 questions to answer · 1 answered`,
`1 answered`, or `no questions`. The task text itself is on the task's page. On
a task page the list of tasks shows `N to answer` in place of "ready to
discuss". An open conversation sits behind a dashed divider (`╎`), like the card and
task lists and a folded conversation's rail. The task's text is the widest
column; the conversation takes about two fifths of what the list leaves. Each
paragraph of the text is its own stop: the one under the cursor has the same
thick amber bar as a selected message, a cell clear of the text (amber marks
the keyboard cursor everywhere: bars, outlines and list marks). A first draft
reads as plain text, however many saves Pair takes to write it. When a later
request (a prompt, or your answers) changes the text, only the paragraphs that
are new since you last saw it get a light green band, edged like a message; the
next change moves the band to whatever it adds, and approving the task clears it. A list's open task or card keeps a grey bar while you are in
another panel; the bar turns amber when the cursor is on it.

A Plan or task conversation starts folded, whether or not anything has been said;
it opens only when you open it (`]`, a click on its rail, or sending a prompt).
Open and empty, it says what it is for ("Talk about task 2 here. Pair can reword
the task, ask you questions or look through the code to answer. It won't change
your files."), and the message cursor's bar rests beside that when you move into
it. Its `]` sits in the last column, open or folded.

Under a task's text sits one fixed place that says what comes next, in the same
spot whether the conversation is open or folded: **For you** with the number of
questions waiting (dots fill in as you answer), the first question, and one
**Answer questions** button (`?`), with the Research and Implementation brief
links beside or under it. Answer walks every open question in turn ("Question 2
of 3"): picking an answer saves it at once and moves on, `→` skips, `esc` stops
and keeps what you answered (the button then reads **Answer 1 question**).
Nothing goes to Pair until the last question is answered; then one message,
"Answered N questions" with each question and answer, appears in the task's
conversation and asks Pair to fold them into the text (changed paragraphs get
the light green band). With nothing left to answer, the same place offers **Approve**
once the text reads right. A question Pair asks live in the task's conversation
counts there too, and the button opens it.

A first link permanently makes existing Plan definitions read-only. Linked Work
rows and **Start another work item** reuse the normal setup with an independent
profile. That action is not implementation and consumes no Plan.

Used Plan **Add task**, an explicit Work-conversation addition request (either
driver), and its bound `pair_add_tasks` tool share one coordinator. The request
approves a complete batch; there is no second task-approval cycle. More than one
linked Work requires one Cancel-first shared-impact confirmation; zero/one links
use an inline explanation. Finished siblings count. Reopening a closed
Plan is disclosed separately from any Work lifecycle.

The frozen payload, exact link set, Plan revision, original and target owner,
source/editor/input receipt and cancellation are rechecked after waits and at
publication. Existing tasks/goal and every Work remain unchanged. Nothing starts,
selects added tasks, expands an old grant or retries a refused/committed batch.
Unused Plans retain normal drafting/approval. See [Shared additions](shared-append.md).

## Reviewed memory and deletion

**Options → Learning memory → Manage memory** is enabled by default, preserving
an explicit Off preference. New learning Work asks before enabling it if it is
off; keeping it off still allows local learning. Either-driver teaching can propose actual local
reasoning, a submitted question or eligible settled learner-code evidence. Reject
is first; edits return to full review; explicit Save alone writes globally.
Model/unknown code, provisional checks and sibling evidence cannot qualify.
Assistance defaults unknown, not independent.

Recall is one exact grounded concept/context per request, at most six dated,
untrusted observations. It cannot substitute for current reasoning, code checks
or permission. Forget, consent/content/location changes invalidate stale recall
and proposals; reviewed Save cannot refresh an old request. See
[Learning memory](learning-memory.md).

Detach retains historical contexts/evidence without live task authority. Deleting
a Plan is blocked by any remaining link, including finished Work. Work deletion
never cascades to the Plan, siblings, source, native sessions or global memory;
Forget is separate. Recheck idleness/current relationships after confirmation.
