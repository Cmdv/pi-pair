# Work UI and explicit action policy

Work and Plans are independent records. Learning is an optional panel of each
Work, under either driver. This guide describes the implemented UI; see
[acceptance](acceptance.md) for automated evidence and separately pending live
walkthroughs, not a promise of native editor acceptance.

## Collections, details and ownership

Home offers **Plans** and **Work**, with inline open/closed groups. Plans show
canonical task/accepted totals once and the number of linked Works, including
finished/closed siblings. Work rows show their own title/status and **Plan:
<title>** or **No plan**. Search follows current titles and relationships, not
technical identity prefixes. Wrapped rows retain UUID-based focus.

**All work / Learning on / Learning off** filters use the saved Learning switch.
Explain and Checked share the **Learning** badge; Off with a path shows **Learning
paused** and is included under Off. Ordinary Off Work is unbadged. Profile is a
separate Tab/click expansion showing the actual approach, help and test settings;
clicking or pressing Enter on the main row opens details instead.

Browsing another Plan, Work or saved context is passive. A read-only preview
shows that record's saved history; it never replaces the current session owner,
starts implementation or reassigns a late reply. **Open work session / Open plan
session** is a deliberate session boundary and refuses while busy. Back retains
the collection query and stable row focus. Refresh/deletion cannot turn an Enter
intended for a removed row into activation of a replacement.

Linked Work has a task overview and task conversations. Opening a task is also
passive; a first prompt/Begin is separate. The **Learning** footer panel and
**Conversation** return share the Work, profile and scoped history. There is no
standalone Learn creation/list door. Learning context selection starts no turn.

## Setup and scoped Options

Title, intent and optional Plan lead to one editable Work profile and up to three
learning goals. Bounded local suggestions are editable drafts, not assessment or
a hidden model request. **Create Work** saves setup; the first prompt starts work.
A linked Plan must be open, nonempty and fully approved/done.

Options explicitly selects **This Work** or **Future Work defaults**. Driving,
Learning On/Off, the two approaches, help, model pauses and testing preferences
remain independent. Hidden choices survive switching. TDD effectively runs tests
after each change without overwriting the prior run preference. Defaults do not
alter existing Works. Work profile changes invalidate affected old requests,
including across awaited dialogs/editor checks.

## Conversation, notes and native selection

Work keeps user/model messages, inline notes and completed edit/write activity.
Reads, shell/helper outputs and private thinking are not copied into this
semantic history. One temporary activity row follows the owning visible request;
it is never saved or restored as a running spinner. Only execution-started tools
count as running. Native Pi retains its prompt loader and retry indicators.

File-change rows expand in place with Enter/Tab or a click; source paths remain
recognisable terminal links. Native Pi selection copies dialogue/code without
painted rails, fold controls or adjacent Plan controls. Edge dragging scrolls
selectable conversation, not the fixed footer or prompt. Narrow Plan/task pages
stack controls and conversation without copying controls as dialogue.

While typing, unchanged underlay frames are reused. Saved workspace content,
geometry/theme and visible navigation invalidate presentation; that cache grants
no request, source or permission authority.

**Notes** (`n`) and **All notes** (`a`) are Work-owned. Notes, immutable snapshots,
revisions, reports and semantic dialogue remain readable without the old native
Pi file. Available native tool activity restores only its display Work/context
provenance. Restore stays stopped: no live Run, queue, source read proof, execution
grant or provisional assessment resumes. Explicit activation and a fresh request
are required. Opening source/highlights is not a check or permission decision.

## Independent endpoints and footer controls

A report says implementation **complete** (`implemented`) or **incomplete**
(`blocked`). A new completed report requires a ready-to-use commit message;
incomplete reports cannot supply one. Neither makes a Git commit, accepts a
task, finishes learning or closes a Plan. A saved implemented report for the
same Work/task keeps explicit user acceptance available after idle followups.

| State | Available implementation actions, subject to current eligibility |
| --- | --- |
| Not started | Write first prompt; passive task/Plan navigation. |
| Active/queued/settling | Inspect available changes and navigate; no completion/revocation halfway through an executing effect. |
| Model-driving checkpoint, abort or blocker | Continue; inspect changes. A small pause is not handback. |
| You-driving work started and idle | Check progress / Check my changes, Continue, explicit finish. |
| Implemented handback | Review/check progress, Continue and explicit Mark task complete (linked) or Close work (standalone). |
| Task accepted | Review available changes, explicit Reopen task; learning remains separate. |
| Work paused/finished/closed or Plan closed | Appropriate explicit Resume/Reopen control, not revived old authority. |

The overview exposes separate Work pause/finish/close and relationship controls.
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
never implements source. Pure conceptual steps need no editor, code note or test.

A path saves its origin approach and actual evidence. Discussion, help and model
output never advance it or establish mastery. Off preserves the path and results
without teaching/assessment actions; changing settings does not rewrite an
unfinished checked step as unchecked reading.

- Optional Explain reading waits for taught content and explicit **Next**.
  Checked learning cannot use unchecked reading as understanding evidence.
- **Answer question** opens stable, once-shuffled opaque choices with no
  recommendation or visible key. **Submit answer** records one attempt; feedback
  stays until separate **Continue**, after either outcome. Incorrect feedback
  asks for diagnosis/repair, not a retry or mastery claim.
- Code practice links a real guidance note and source baseline. **Check my
  changes** captures saved source/editor state. A model result is provisional
  until settlement; a pass waits for explicit **Next**, which checks source,
  guidance, scope and editor again. Failure, cancellation, dismissal or changed
  evidence never unlocks it. Original note code remains immutable.
- Default code authorship is unknown. **Identify contribution and check** records
  explicit user/model/mixed/unknown attribution; mixed needs a concrete learner
  contribution. Model delivery is not a learner achievement.

Existing journey, question and source-settlement engines are retained inside
Work. See [Work learning](work-learning.md).

## Plan details and additions

Task text, saved questions, **Research** and **Implementation brief** stay
separate. Tab/click expands each section independently; Enter on a section does
not approve, expand or implement. Only the brief shows queued/building status
during approval; research remains readable. Missing brief means pending
approval, not missing research. Task Waves stop at saved drafts.

A first link permanently makes existing Plan definitions read-only. Linked Work
rows and **Start another work item** reuse the normal setup with an independent
profile. That action is not implementation and consumes no Plan.

Used Plan **Add task**, an explicit Work-conversation addition request (either
driver), and its bound `pair_add_tasks` tool share one coordinator. The request
approves a complete batch; there is no second task-approval cycle. More than one
linked Work requires one Cancel-first shared-impact confirmation; zero/one links
use an inline explanation. Finished/closed siblings count. Reopening a closed
Plan is disclosed separately from any Work lifecycle.

The frozen payload, exact link set, Plan revision, original and target owner,
source/editor/input receipt and cancellation are rechecked after waits and at
publication. Existing tasks/goal and every Work remain unchanged. Nothing starts,
selects added tasks, expands an old grant or retries a refused/committed batch.
Unused Plans retain normal drafting/approval. See [Shared additions](shared-append.md).

## Reviewed memory and deletion

**Options → Learning memory → Manage memory** is separately disabled by default.
Learning On does not enable it. Either-driver teaching can propose actual local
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
a Plan is blocked by any remaining link, including closed Work. Work deletion
never cascades to the Plan, siblings, source, native sessions or global memory;
Forget is separate. Recheck idleness/current relationships after confirmation.
