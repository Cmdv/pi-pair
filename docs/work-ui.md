# Work conversation and footer policy

## Conversation

Work retains user/model messages, inline notes, and completed `edit`/`write` tool calls.
Reads, commands and helper tools remain available in native Pi chat, not Work.
Work and Plan/task show one temporary activity spinner as the last conversation row,
after messages, file changes and queued requests. Its detailed description
updates in place: Reading a path, Running a command, Updating plan, Thinking, Replying,
or preparing a tool. It is clipped to one physical line, never wrapped. Pending file
changes do not create additional spinners; they appear as file-change rows on completion.
Only execution-started tools are treated as running, not later calls still waiting their turn. If tools overlap, the most recently
started active one is shown; finishing it reveals any earlier still-running tool.

The activity is scoped to the visible request's plan/task and clears when it finishes,
is aborted, or the user leaves that view. It is never saved or replayed as history.
Tool output and private thinking content are not included. Pi's native working loader
remains on the prompt's top border alongside this conversation row; retry/compaction
indicators also stay native. Learn uses its saved dialogue and navigation below.

Typing and cursor movement use Pi's immediate editor rendering without a second
per-key Pair redraw timer. While composing, unchanged Pair frames are reused;
static message paint/copy rows are reused during activity ticks too. Navigation,
content updates, external saves, geometry and theme changes invalidate the relevant
cache, keeping activity, selection and layout current.

File-change rows keep original paths so terminals can recognise links. Clicking
anywhere outside a terminal-handled link, or pressing Enter/Tab on a focused row,
toggles content/diff and output **in place**. Clicking again collapses it; it does
not navigate to Chat. A blank line follows each message and file change, outside
its coloured block and clickable area. On session resume, available Pi transcript
changes keep their original subject/task display scope, including queued requests;
browsing another task never reassigns them. This restores only presentation, not
old requests, permissions or loaders. File-change details are not imported into
Pair's independent semantic history; that history and notes still work without
the original Pi file.

A successful `pair_report` is shown as **Handed back** or **Blocked**, explicitly
stating whether the task implementation is complete. `implemented` means complete
and awaiting your acceptance; `blocked` means incomplete. New completed reports
require a ready-to-use **Commit message** (subject and optional body). Incomplete
reports cannot supply one. No report marks a task done or creates a git commit.
A Markdown summary and separate **Checks**, **Changes** and **Commit message**
sections follow when present. Report fields survive resume; older reports remain
readable without inventing a missing commit message.

### Mouse selection

Work, Plan/task and Learn expose their full virtual conversation to Pi's native
selection engine. Copy excludes painted rails, focus/fold controls and note-open
hints—not literal pipes or code indentation. Dragging at or beyond the top/bottom
edge scrolls the conversation while extending selection, including off-screen
text. Highlighting stops at the conversation bounds, above the fixed footer and
prompt, and excludes neighbouring Plan/task controls. Pi retains word/line
selection, copy-on-select preferences and clipboard handling. Navigation, dialogs,
reflow and disposal clear Pair-owned selection and stop dragging; native Chat is
unchanged. Terminal-owned selection (such as Shift-drag) bypasses this handling.

## Saved lesson navigation

Learn retains the same full-width dialogue and notes, with a fixed plain footer.
A new saved lesson starts no model turn. **Start lesson** (`s`) opens initial
ungraded reasoning probes; there are no recommended answers or grades. The path
records its rationale, scoped user evidence, current step and read/code/answer
expectations. **Path** (`t`) expands the coarse map. Teaching is saved inline in
the same dialogue, not another transcript. **Discuss step** (`s`) discusses the
current step without advancing it; attached lessons use **Choose task** (`u`).

Only a taught Lesson reading step offers **Next** (`e`, or click). It advances
once while idle and teaches the next saved step. It is not an assessment or task
completion. Deep, code and answer steps cannot use reading Next.

A taught code step links to an open guidance note with observed source baselines.
Write and save the implementation, then choose **Check my changes** (`v`, or
click), also available from the linked note in Notes. Checking captures saved
source and editor ownership; the model's result is provisional until its request
finishes. Failed, missing, cancelled, stale or changed-source assessments cannot
unlock Next. A pass retains the note's original code and comparison baseline,
adds assessed code as revision evidence, and waits for **Next** (`e`, or click).
Next independently rechecks source, saved buffers, guidance, mode, scope and
revisions, advances once while idle, then teaches the next step. Revising,
completing or dismissing guidance cannot reuse its old pass. An interrupted check
can be retried without treating it as a completed assessment.

A taught answer step can save an application question. **Answer question** (`q`)
opens the shared modal: select a choice, then explicitly **Submit answer**.
Choices have opaque stable identities and are shuffled once; no option is
recommended, and the answer key/feedback are hidden until submission. Escape
leaves it unanswered. A submitted question cannot be retried or replaced.
Feedback stays visible until the separate **Continue** (`e`, or click), after
either outcome. An incorrect result requests diagnosis/repair before another
concept, not mastery or another attempt at that question. Question, answer,
feedback and discussion share Pair history with task/step associations; no source
note or code evidence is fabricated.

Paused modes preserve data without lesson actions. Paths, question order and
results resume without the old Pi file. Request ownership, mode, generation,
plan/path revision and cancellation are checked afresh, including after queuing.

## Learning-memory controls and reviewed observations

Options section **4 · Learning memory** opens explicit user-wide controls:
enable/disable, typed custom location, inspection/correction, Forget topic/all,
and reviewed import/export. Native prompt input preserves drafts; Escape cancels,
and absolute paths are literal input, not model requests or commands. Location
switching disables use without moving or merging data. Lesson deletion keeps
global observations and explains the separate Forget action.

When enabled before a human-driven lesson request starts, Pair can propose a
compact observation from its saved user reasoning, submitted question or settled
code result. The existing question UI shows the exact global draft and a local
evidence excerpt (never copied globally). Reject is first; Edit and assistance
choices return to full review before Save. Unassessed/cancelled code and other
tasks' evidence cannot qualify. Current owner/mode/step/evidence, saved plan and
global record version are rechecked when saving; Stop, Forget, disable or a
location change cannot leave a stale proposal writing data.

Enabled lessons may explicitly retrieve one concept/context per request, grounded
in its captured goal, step or reasoning. Both labels must match after
normalization; at most six dated observations retain contrary outcomes and help
levels. Nothing is injected eagerly. Retrieved claims are untrusted hypotheses
for probes and connections, never mastery or permission to skip application
checks. Forget, disable, corrections, new records or location changes invalidate
subsequent tools in a request that consumed the old record. A reviewed save does
not silently refresh that old context: start a new request. Neither retrieval nor
proposals advance lessons, alter checks or grant tool authority.
See [Learning memory](learning-memory.md) for the private storage/retention boundary.

## Footer action matrix

In Work views, the driver is **Model driving** (`driver: model`) or **User driving** (`driver:
user`). Learning depth, help level, test settings and pause size do not add footer
actions; they shape the conversation instead. In particular, a small model
checkpoint is not a task handback.

| Task/work state | Model driving | User driving |
| --- | --- | --- |
| Running, starting, or queued (including native Pi activity) | View changes, if any | View changes, if any |
| Not started | Write first prompt | Write first prompt |
| Started; paused, aborted, checkpointed or blocked, before any completed report | Continue; View changes, if any | Check progress; View changes, if any; Continue; Finish |
| Same user-driven state, with open guidance notes | — | Check my changes instead of Check progress; remaining actions as above |
| Handed back (`implemented` report), including later idle/paused turns | Review changes (Check progress if none); Continue; Finish | Review changes (Check progress if none); Continue; Finish |
| Task complete, work still open | Review changes, if any; Reopen task | Review changes, if any; Reopen task |
| Work closed | Review changes, if any; Reopen work* | Review changes, if any; Reopen work* |
| Task needs plan approval | View task plan | View task plan |

- **Finish** means **Mark task complete** for a plan task or **Close work** for
  standalone work. Model-driven completion is offered after handback;
  user-driven completion is available once work has started and is idle.
  A saved completed report for this task keeps Finish available after follow-up
  questions, later blockers and session restoration, even when the latest turn
  says Paused. Reports for another task, Learn or a note do not qualify. Existing
  approval, closed-state and busy gates still apply; saved reports grant no tools.
- A blocker alone is a pause, not completion. **Continue** sends the next model turn;
  users can also type a decision or further instructions in the prompt.
- Plan-backed work adds **Choose task** and **View plan** in every state, including
  while running. Standalone work has neither.
- *On a closed plan whose selected task is complete, **Reopen task** replaces
  Reopen work; reopening it also reopens the plan.
- Task overview offers **View plan**, **Close/Reopen work** (only when idle), and
  **Back**. Opening an unstarted task starts its work turn automatically; viewing
  the plan or a plan task does not start work.
- Review dialogs use the same completion/continue eligibility. No completion or
  close/reopen action is offered while a run is active or queued.

## Plan task details

Task pages show **Research** and **Implementation brief** as separate sections.
Saved sections start collapsed; Tab or a click expands each independently. Enter
on a section does not expand it or start work. Missing research says **none
saved**; a missing brief says **pending approval**. Approving task text generates
its implementation brief using the recorded answers, saved research and
conversation; it does not replace the research.

Only the Implementation brief section shows **queued** or **building** during
approval. Saved research remains readable and independently expandable throughout.
When generation finishes, the brief shows **saved** and is available to expand.
Generated plan Markdown and task text use the same Research and Implementation
brief headings.

## Attached plan browsing

Once a plan is used by Work, its existing content is read-only. Plan and task
screens retain the goal, task list, task text, saved questions/answers, expandable
Research and Implementation brief sections, Next task/Back navigation, and Show
file. They do not offer Ask, Answer, Approve, Start work, editing, deletion or plan
close/reopen controls.
The normal prompt routes to ordinary Chat, with no planning-tool authority.
**Back to work** returns to the existing Work view without starting another turn.

The append-only exception is **Add task** on Plan, or an explicit request in Work
chat (either driver). The model saves each addition's complete text and brief,
plus any research, through `pair_add_tasks`. These additions are approved by the
request: no new approval cycle is required. Existing tasks, answers, approvals,
completion and the goal cannot change. No added task starts automatically, and
the current Work selection is preserved. Adding to an all-done/closed plan opens
it again without reopening its completed tasks. Stale requests, unsaved plan
buffers and aborted requests cannot commit an addition.

Plans still being authored retain their normal draft/approval flow. Completed
tasks are read-only even there; changing one requires explicitly reopening it
first through Work's existing action.
