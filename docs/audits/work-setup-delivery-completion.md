# Work setup, delivery and completion — terminal journey audit

## Read this first

This is Task 2's code-driven audit, not an implementation or a proposed Plan. It covers standalone and Plan-linked Work, both drivers, active and saved views, setup, dispatch, review, acceptance, interruption and lifecycle changes.

**The most consequential problems are:**
- Browsing the current task can abort its live request (P2-01).
- Accepting a task from one Work changes the shared Plan and invalidates other Plan-bound requests without making that scope explicit (P2-02).
- Task-list status can describe the selected context rather than the row's task (P2-03).
- Detaching a selected Plan task can leave a Work with historical evidence but no visible route to a live implementation context (P2-12).

The remaining findings concern action meaning, recovery, missing context, persistent UI, capability disclosure and partial setup outcomes. Findings are proposals, not agreed redesigns.

### Basis and limits

- **Code-confirmed** means a rendering condition, handler and/or persisted-state transition was followed in the current working tree. It does **not** mean the interaction was reproduced in a running terminal.
- **Judgement** means an assessment of necessity, timing, prominence, scope or likely user impact. **Runtime gap** identifies what source inspection cannot establish.
- **Greenfield:** existing behaviour, documentation and test assertions are not design authority or compatibility requirements. Recommendations do not assume migrations, backwards compatibility or regression preservation. Earlier explicit user decisions remain decisions, not claims about implemented behaviour.
- The six named Work fixtures were inspected as source, not executed or treated as usability evidence. Documentation was not used to decide which behaviour should be retained. A previously documented review warning is not proposed for restoration merely because a document or fixture expects it.
- No application changes, new tests, Plan additions, task reordering, Work lifecycle/completion changes or project checks were made for this audit. The supplied screenshot shows a Plan task, not Work; it is not runtime evidence for this report. Companion editor behaviour and detailed learning/memory journeys are outside scope.

## 1. Distinguish these operations

| Operation | Actual boundary in the current code | Design assessment |
| --- | --- | --- |
| Browse a Work/task, read history or a saved diff | Changes the displayed destination; does not itself send a model request. Owned task selection also writes the selected context and currently cancels requests. | Browsing should be safe and clearly different from starting; see P2-01. |
| Choose a Pi session / adopt Work | Retargets execution ownership or explicitly opens/resumes a native session. Captured input/action is revalidated before replay. | An intentional scope boundary, not redundant navigation. |
| Start task / Continue / send a prompt | Dispatches or queues a request with a Work/context binding. Driver and eligibility determine implementation versus guidance. | Show the destination and dispatch effect before activation; P2-04. |
| Read or mark a comparison | Operates on recorded, exact before/after snapshots. Manual marks are session-local; unavailable comparisons cannot be marked. | Useful review state, neither delivery acceptance nor a write permission. |
| Read a card / Mark done / Check my changes | Reading and explicit card completion differ; checking creates a guarded feedback request against saved source. | None should masquerade as accepting a Plan task. |
| Model handback | Records summary, checks, commit-message suggestion and an implemented/blocked report. | An assessment to review, not automatic task or Work completion. |
| Mark task complete | Linked: canonical Plan task completion. Standalone outline: Work-local task/context completion. | The different scope needs to be visible; P2-02. |
| Finish Work | Sets Work lifecycle status to finished. Does not complete outstanding tasks or close the Plan. | A separate explicit decision, not a synonym for accepting delivery. |
| Stop Work / stop Pair / interrupt the native agent | Respectively clear Work ownership, withdraw Pair participation/policy, or interrupt running activity. | Different effects need different language; P2-05. |
| Reopen task / Work / Plan | Changes that particular object's eligibility; does not revive an old request, permission or cancelled action. | Guide the user to the actual prerequisite; P2-13. |

Sources: C04–C09, C12, C15–C17 below.

## 2. State and transition map

The inventory in section 3 is part of this map, not a separate generic layout review. I07, I19, I23 and I24 apply to post-creation states where their visibility conditions hold. Other inventory IDs identify the particular elements at each state.

### A. Find and create Work

| State | Trigger → actual transition, including cancellation | Elements |
| --- | --- | --- |
| W01 | Open the Work collection; filters/search change the list, not execution ownership. Pick opens active/saved/foreign Work. New work opens a draft; a foreign project offers an explicit switch instead. | I01, I07, I24 |
| W02 | Draft details choose name and standalone/linked mode. Linked setup requires a usable, fully accepted Plan; validation remains local. Cancel publishes no Work. | I02, I24 |
| W03 | Choose driver, Learning, conditional Help and Test style. Focus previews explanations; activation changes the draft. Pauses/Run tests are available later in Options, not this compact step. | I03, I24 |
| W04 | Standalone setup optionally records a goal; linked Work uses the Plan goal and skips this step. Back keeps the draft; Cancel discards it. | I02, I24 |
| W05 | When needed, memory consent is a separate user-wide choice, not an inferred consequence of choosing Learning. No model turn is started here. | I05, I24 |
| W06 | Final current/new Pi-session choice commits creation. Learning Off waits; Learning On starts read-only route setup. Before commitment Cancel publishes nothing. Memory, Work publication and activation are separate operations; later failures need not roll back earlier success (P2-11). | I05, I06, I23, I24 |

### B. Orient, browse and start

| State | Trigger → actual transition, including cancellation | Elements |
| --- | --- | --- |
| W07 | A fresh standalone, Learning-Off Work without an outline opens directly in an empty conversation. There is no task overview, goal block or visible first-prompt guidance; the native prompt is the entry point (P2-07). | I07, I09, I11–I13, I19 |
| W08 | Learning-On creation starts the route-setup boundary: working/proposed route, Learn/Build choices and explicit acceptance/skip. Accepting a route is not implementation or evidence of learning. Detailed route/path design belongs to Task 3. | I07–I09, I11–I13, I19 |
| W09 | Linked/outlined Work opens its task overview: goal, completion meter, Next task and task list. Untouched Learning tasks can show a locked preview/Skip ahead; Learning Off permits passive selection. Unaccepted tasks point back to their Plan definition. | I07–I10, I19 |
| W10 | Saved or foreign Work is projected read-only for browsing. A local model action requires explicit session adoption; foreign interaction requires project switching and repeating the action. Cancel keeps the previous owner and restores held input only when its destination is still valid. | I01, I06–I10, I15, I18, I23 |
| W11 | Pick a task to open it; Start task opens and dispatches, whereas Continue task from the overview opens and returns. Owned selection currently cancels even a same-task request (P2-01); subsequent prompts still require fresh eligibility. | I08–I13, I19 |

### C. Work, check and review

| State | Trigger → actual transition, including cancellation | Elements |
| --- | --- | --- |
| W12 | During running/queued activity, ordinary mutation/dispatch controls are disabled or guarded; task browsing and reading can remain available. The native prompt can queue captured input. Busy/current-scope indicators must not suggest that a preview owns the request. | I07–I15, I19, I23 |
| W13 | Model-driving Work uses the conversation plus inline Changes/Cards. Changing rows does not automatically open an editor preview; opening a comparison is explicit. Panel folds/width can replace the conversation with the panel rather than create a new journey stage. | I07, I10–I15, I17–I19, I22, I24 |
| W14 | User-driving Work presents guidance cards, source references, Mark done/Reopen and Check my changes. A check is feedback, not implementation or task acceptance; an editor buffer-state capability is currently required (P2-10). Diff review uses the modal branch. | I07, I10–I13, I15, I17–I19, I23 |
| W15 | A blocked report produces blocker/continuation guidance. Mark blocker resolved records a user acknowledgement only. Continue is nevertheless enabled and dispatches without requiring that acknowledgement (P2-06). | I11–I13, I16, I19, I20 |
| W16 | Stop, cancellation, denied tools, failed activation or failed checks keep distinct effects. A cancelled live question does not grant an answer; saved history is not a resumable request. Transient Activity failures and persistent local error overlays differ. No automatic retry is justified by returning to the page. | I06, I11–I13, I19–I21, I23 |
| W17 | Handback renders Summary, Checks and suggested Commit message in the conversation. It exposes explicit continuation/acceptance actions; a prior implemented handback can remain available after a later follow-up. Neither report status nor green review marks complete anything automatically. | I11–I19 |
| W18 | Open current/older handbacks and recorded comparisons. No snapshots, partial coverage, changed-since state and unavailable comparisons are distinguished. Escape closes a local reader/preview before the enclosing review; closing review does not send, accept or commit. Saved/foreign snapshots can use local text without adopting that Work. | I14–I19, I22–I24 |

### D. Accept, finish and recover

| State | Trigger → actual transition, including cancellation | Elements |
| --- | --- | --- |
| W19 | Mark task complete in linked Work changes the canonical Plan task, not Work status. Reopen task reverses that canonical completion, but the offered action fails when the Plan is closed without first surfacing the required Plan reopening (P2-13). | I08–I10, I16, I19, I21 |
| W20 | Completing an outlined standalone task is Work-local. Empty standalone Work has no task acceptance layer; More focuses the prompt and Finish work is the separate lifecycle decision. | I08–I10, I16, I19, I21 |
| W21 | Finish Work commits finished status, then can offer linked-Plan closure. Keeping the Plan open or cancelling that second choice does not unfinish Work. It currently does not offer the optional selective sibling-Work closure requested in Task 1. | I16, I19, I21 |
| W22 | An actually lifecycle-paused Work requires explicit Resume work. Ordinary settled activity also says “paused” although Work remains open; there is no Pause work entry in Manage (P2-05). Resume does not replay an old request. | I08, I11–I13, I19, I21 |
| W23 | Finished Work can be read and explicitly reopened for further delivery. Completed task, finished Work and closed Plan can impose separate prerequisites. Reopening does not reset unrelated completion or accept new scope. Learning has separate eligibility and is handed to Task 3. | I08–I10, I19, I21 |
| W24 | Detach Plan retains historical task bindings/evidence and clears implementation participation, but leaves the historical context selected. Without an outline/Learning task picker, the next implementation prompt has no visible live-context path (P2-12). | I07–I10, I19, I21, I23 |
| W25 | Delete Work is a separate, irreversible confirmation for that Work's local history/cards/evidence. Plan, siblings, source files, native Pi sessions and global memory are not deleted. Cancellation deletes nothing; deleting a Plan remains blocked while any Work is attached. | I21, I23, I24 |
| W26 | Options can edit the displayed Work rather than the executing owner. Profile changes invalidate relevant old requests, not learning evidence; intent/goals and user-wide memory/permission controls have different scope. Return/cancel/focus must stay tied to the intended destination. | I03–I07, I19, I23, I24 |

The two drivers converge at identity/session selection, request ownership, handback and lifecycle boundaries. They differ in who writes code, which feedback actions are available, and inline versus modal review. Linked and standalone Work converge there too, but task completion and goal/task sources have different scope.

## 3. Per-state element inventory and hierarchy decisions

Each row records purpose, conditions, scope, location, cost/overlap and an assessment. Actions include their actual effect. The W-map above specifies applicability; conditions below further narrow it. “Keep” means the element serves a current need, not that its implementation is a compatibility constraint.

| ID | Element, timing, scope and actual action | Location, overlap/space cost and recommendation |
| --- | --- | --- |
| I01 | Work collection: project/status/Learning filters, search, Work rows, relationship and This session badge. New work drafts; row selection browses; foreign project switches explicitly. | Primary collection body with fixed creation footer. Columns yield to width; filters describe different dimensions, not duplicate profile controls. **Keep** identity/filter functions; retain the session badge independently of keyboard focus. Empty/no-match text is necessary. C01. |
| I02 | Setup name, mode, Plan selector and optional standalone goal; errors block forward movement. Back/Cancel preserve or discard only the uncommitted draft. | Modal body before delivery. Required fields deserve prominence; optional long goal text should not obscure progress/navigation. **Keep** staged creation; make commitment/result boundaries explicit rather than adding all settings. C02. |
| I03 | Driver, Learning, conditional Help, approach explanations and Test style. Full editing adds Model pauses/Run tests; TDD constrains the effective run policy. | Creation/profile and later Options. Focus text and summaries can repeat but serve prediction versus recall. **Keep** compact creation; offer an accessible effective-policy summary at start, not every advanced control on every step. C03. |
| I04 | Options target/scope label, Work profile/intent/goals, permission scope and memory controls. Edits target a saved Work revision; opening Options alone does not adopt it. | Secondary modal. **Keep** explicit selected/current Work identity, including narrow layouts; don't merge Work settings with session/project/global permission or user-wide memory scope. Task 4 owns shared navigation, not this scope assessment. C03, C05. |
| I05 | Conditional memory consent explains a user-wide effect separate from Work Learning; final setup applies it before Work publication. | Dedicated setup step, not a badge or inferred toggle. **Keep** explicit consent; disclose partial success on failure. Detailed memory choices belong to Task 3. C02. |
| I06 | Final current/new choice and later current/new/previous/cancel chooser; previous-session discovery may temporarily disable that option. Foreign switch has a separate warning and no automatic replay. | Modal action boundary. The extra step is meaningful only for adoption; **do not demand it for passive browsing**. Use native “session” consistently; preserve held-input and stale-destination explanations. C02, C04–C05. |
| I07 | Breadcrumb, project/driver context, relationship/status and read-only saved-view provenance. They identify displayed versus executing scope; breadcrumbs are not direct brief links. | Header/main-lane context, plus overview heading. Rows cost scarce height and labels truncate. **Keep** one persistent identity anchor, put expanded metadata on demand, and make preview/owner differences explicit rather than repeat titles. C01, C05, C13. |
| I08 | Overview goal, completion meter, Next task and route boundary; task list with done/current/locked/open, running/queued/status and Learning targets. Task click browses; Start dispatches; Skip ahead is not completion. | Main body, replaced by task detail. **Keep** progress and task selection, but derive row status from each context (P2-03). Make continuing navigation sound like navigation. Order consequences reference P1-08, not a second reorder proposal. C06, C08. |
| I09 | First-prompt/next-task guidance and effective Work intent. Empty Learning-Off standalone has neither overview goal nor visible initial guidance. | The blank conversation and native prompt compete with an empty sidebar for attention. **Conditionally show** a compact start cue/goal and policy access until the first useful exchange; remove it afterwards. No permanent onboarding panel. C06, C11, C14. |
| I10 | Task definition/brief, Plan reference, Work goal and profile summary. The model receives context, but task detail shows mainly its title; View plan goes to the Plan, not directly to the selected brief. | Overview/reference actions versus active conversation. **Make current scope available on demand at the point of work**, without repeating the whole Plan or brief in every message. Profile collapse is useful; lack of access is not. C03, C06–C07, C13. |
| I11 | Native prompt, destination/queue label, working/question/status cue and draft marker. Sending targets captured Work/task/card scope; native retry/compaction feedback can supersede Pair status. | Native editor border/prompt, not another Work panel. **Keep** destination and unsent-draft cues. Avoid a second generic “write a prompt” footer action; report actual waiting, queued or stopped state. C04, C08. |
| I12 | Activity: scoped live tool/feed information, queue and errors. A live question temporarily takes precedence; saved/foreign views must not impersonate the current run. | Outside conversation scroll but within the main lane. Feed can reserve/pad up to six rows. **Keep live/progress information conditionally**, reduce blank reservation, and don't treat the separate footer band as proof Activity should span the screen. P1-07 shared cause. C14. |
| I13 | Next/app guidance and optional model suggestions; currently suppressed for ordinary idle/interrupted turns without a report/decision. It is not a second task selector. | Pinned main-lane guidance above the full-width action footer; duplicates become costly when they restate report/prompt/actions. **Use one concise consequential next step**, keep detail on demand, and apply the agreed unresolved-notice policy without auto-retry. P1-11/S20. C06, C13–C14. |
| I14 | Model-driving Changes panel: handback selector, summary expansion, files, status glyphs, comparison/detail reader and older/newer controls. It reads recorded snapshots, not arbitrary Git state. | Sidebar above Cards, or the main page when narrow and manually opened. **Keep scope/path/coverage warnings prominent**; show bulky descriptions on demand. Empty persistent chrome should yield content space (P2-08). C11–C13. |
| I15 | User-driving review modal and saved/local frozen review: counts, filter/unmarked selection, comparison controls, file/details/local text, availability and changed-since warnings. Navigation/close does not accept or send. | Temporary modal versus model inline review. **Keep useful branch differences** and explain them; make missing comparisons unmarkable. Don't add a mandatory review gate merely to match old assertions. C12. |
| I16 | Handback Summary/Checks/Commit message, blocked/implemented distinction and explicit acceptance. Prior handback evidence may stay readable after follow-up. | Durable conversation content, with compact current-state/action feedback elsewhere. **Keep the delivery artifact** and visible acceptance scope; put repetition/detail on demand. A commit suggestion is not a commit; a handback is not acceptance. C09, C14. |
| I17 | Cards grouped by request, kind/title/count and read/completion glyphs; guidance, explanation and change cards have different purposes. Reading a non-guidance card can mark it read; guidance completion is explicit/check-driven. | Sidebar lower list/rail and focused card page. **Keep only useful current references prominent**, older groups on demand. Label read/guidance/check status distinctly from task acceptance; don't use a green group as a delivery signal. C11. |
| I18 | Card page: pinned code/location, saved-versus-current context, card conversation, Previous/Next, source/Edit file, Check my changes, Mark done/Reopen. Actions operate on the card, not Plan completion. | Focused content with its own footer. **Keep a clear Back route and source reference**, show saved/dirty/unavailable context before checking, and disclose editor requirements before a dead-end click. C10–C11. |
| I19 | Footer/menu/shortcut actions: review, Continue, acceptance, Learning, Choose task, View plan, Manage and Back. Busy state disables consequential actions; click/shortcut footer controls intentionally differ from arrow-selectable body rows. | Fixed full-width footer; wrapping consumes height. **Put the one current consequential action first**, keep lifecycle/destructive actions in Manage, remove/rename More and passive Continue task ambiguity. Shortcuts should expose the same effect, not imply hidden dispatch. C06, C09, C13. |
| I20 | Blocker summary, Mark blocker resolved and Continue. Acknowledgement changes history only; current Continue can dispatch while unresolved. | Report/Next/footer overlap at a consequential decision. **Choose honest guidance**: either describe acknowledgement as optional or define a real prerequisite; don't promise an order the handler ignores. Do not automatically turn a question into a blocked report. C09, C14. |
| I21 | Manage Stop/Finish/Resume/Reopen/Detach/Delete, plus optional Plan-close and delete confirmations. They affect different objects; current busy/ownership checks condition availability. | Secondary menu and explicit confirmation, not permanent primary actions. **Keep explicit destructive/shared effects**, name affected objects, distinguish subsequent Plan choice from already-finished Work, and provide reachable continuation after detach/reopen. C09, C15–C17. |
| I22 | Inline mark key versus modal mark key. Inline r adds a manual mark and closes its reader; modal r toggles a manual mark; apply-approved exact comparisons remain separate. | Local reader hint/footer. **Correct the inline “Toggle mark” copy** instead of forcing uniform mechanics (P2-09). The key alone should never mean accept/write/commit. C11–C12. |
| I23 | Validation, capability refusal, stale-context feedback, unavailable snapshots, persistent Pair error modal and transient Activity errors. Late input/preview results are destination-guarded. | Near the affected control where possible; local overlay for errors, Activity for live feedback. **Keep the specific reason and next safe action**, not a generic reconnect instruction when no editor was configured. No disappearing unresolved interruption, silent fallback to another scope or automatic retry. C04–C05, C10, C12, C14. |
| I24 | Modal step/title/help, fixed navigation, focus outlines, scroll hints, fold rails and width-dependent panels. Defaults/remembered choices change composition, not lifecycle. | Shared frame: Work panel defaults open at width 96+, 30–44 columns; opened narrow panels can replace chat. Frame falls back below 38 columns/12 rows. **Retain useful navigation**, reduce repeated legends/empty reservations before shrinking actual content. Need terminal validation, not a screenshot-derived redesign. C02–C03, C13. |

## 4. Findings

Priorities: **High** risks misleading scope, request validity or reachable continuation; **Medium** materially obscures decisions/context or wastes delivery space; **Low** is a bounded local mismatch. These are audit priorities, not implementation approval. Each finding separates source behaviour from judgement; the runtime matrix below remains unexecuted.

### P2-01 · Browsing an owned task can cancel its live request — High
- **Trigger/code:** open the current Work task, including the same task, while a request is registered. `openWorkTask` calls selection unconditionally; storage preserves the epoch on a no-op, but runtime selection always cancels matching requests. Sources: `src/view/shell/view.ts:226-239`, `src/app/session.ts:277-280`, `src/core/storage/workspace-store.ts:440-449`, `src/app/workspace-runtime.ts:92-127`.
- **Impact judgement:** a browsing action can invalidate tools/questions without an intelligible stop transition. Aborting a controller does not itself close Run or stop the native agent.
- **Recommendation/dependency:** separate view navigation from execution selection; make same-task selection idempotent and any real scope-changing interruption explicit. Do not revive old authority. This is the Work exposure of the source defect in `docs/audits/request-cancellation.md`, not proof of that earlier incident's initiating gesture. Task 4 consumes the shared cancellation feedback.
- **Runtime gap:** active and queued same-task/different-task navigation, including the visible result after cancellation.

### P2-02 · A Work-local completion action has shared Plan effects — High
- **Trigger/code:** Mark task complete/Reopen task in linked Work calls canonical `acceptTask`; `setTaskDone` changes Plan state/revision and runtime aborts matching registered Plan-bound requests. No affected-Work confirmation appears on this path. Sources: `src/view/pages/work/actions.ts:121-125`, `src/core/storage/workspace-store.ts:420-428`, `src/app/workspace-runtime.ts:113-127`.
- **Impact judgement:** the user can mistake delivery acceptance in this Work for a local action. Other linked Work sees the canonical completion, and other Plan-bound requests can lose validity. This does not claim immediate cancellation of every process/window.
- **Recommendation/dependency:** make the acceptance object explicit, with affected scope before committing. Decide deliberately between canonical Plan acceptance and a Work-local delivery-attempt concept; neither storage shape nor old terminology settles that design. Keep report/check/read status separate. Link P1-06 and Task 1's shared-impact decisions.
- **Runtime gap:** multiple linked Works, registered requests on another task, and source-effect/stale-binding guards.

### P2-03 · Task-list status can belong to a different task — High
- **Trigger/code:** list a non-selected, non-completed open task during/after another context's activity. Row rendering falls back to `Shell.label(task)`, but that method reads selected-only projected progress and compares the run to the selected origin, not the requested task. Saved proxies return no label. Sources: `src/view/pages/work/page.ts:114-136`, `src/app/session.ts:563-568`, `src/core/work/presentation.ts:19-28`, `src/view/shell/presentation.ts:36-58`.
- **Impact judgement:** an untouched row can say working; a previously handed-back/paused row can lose its status or become next/not started. This undermines the overview's main orientation function.
- **Recommendation/dependency:** derive each row from its own persisted context, canonical completion and task-specific live/queued activity. A saved view should retain progress without claiming execution ownership. Coordinate vocabulary with P2-05.
- **Runtime gap:** multiple begun contexts, both Learning states, saved views, queued and live labels together.

### P2-04 · Continue task, Continue and More conceal different effects — Medium
- **Trigger/code:** overview Continue task only opens the task; detail Continue sends a request; standalone More only focuses the native prompt. Sources: `src/view/pages/work/page.ts:78-86`, `src/view/pages/work/actions.ts:42-57`, `src/view/pages/work/actions.ts:128-136`.
- **Impact judgement:** similarly prominent actions do not reveal whether they navigate, dispatch or just expose an existing input. More suggests an undisclosed action/menu while duplicating prompt access.
- **Recommendation/dependency:** use navigation wording such as Open task for a passive return and a destination-specific continuation label for dispatch. Remove More or replace it with a genuinely useful, clearly named effect. Don't add an extra prompt button by default. Task 6 compares this with Plan actions.
- **Runtime gap:** first-use comprehension, keyboard focus and native draft preservation through each route.

### P2-05 · Paused describes both ordinary progress and a lifecycle gate — Medium
- **Trigger/code:** any non-ready settled turn becomes progress outcome paused, including idle conversation/checkpoint/abort. Work lifecycle status paused separately requires Resume; Manage has no Pause entry. Stop Work clears ownership instead. Sources: `src/core/work/status.ts:8-24`, `src/core/work/lifecycle.ts:16-36`, `src/view/pages/work/page.ts:211-221`, `src/view/shell/view.ts:564-568`.
- **Impact judgement:** “paused” does not tell the user whether to send another prompt, resume lifecycle eligibility, restart Pair or recover an interrupted request.
- **Recommendation/dependency:** use one clear delivery-state vocabulary and name lifecycle actions by their effect. Show a resume action only for a real gate; explain stop versus interrupt without adding controls solely to match existing types. Task 4 owns the common interruption presentation; Task 3 owns teaching eligibility.
- **Runtime gap:** settled non-report turns, interrupted calls, actual lifecycle-paused Work and Pair-off restoration.

### P2-06 · Blocker guidance prescribes an order the action does not require — Medium
- **Trigger/code:** blocked Work says to mark the blocker resolved before continuing, but Continue dispatches without checking acknowledgement. Mark resolved only appends history. Sources: `src/view/pages/work/page.ts:238-261`, `src/view/pages/work/actions.ts:58-74`, `src/view/pages/work/actions.ts:128-136`.
- **Impact judgement:** the user cannot infer whether resolution is an execution gate, a status note or the act of continuing itself.
- **Recommendation/dependency:** choose an honest interaction: optional acknowledgement with accurate copy, or a deliberately defined prerequisite. A hard gate is not assumed; continuing may be useful to discuss a blocker. Preserve explicit questions for decisions rather than encouraging blocked reports. Link S20's durable unresolved notice.
- **Runtime gap:** acknowledgement followed by follow-up, newer blocker reports, and prompt versus footer continuation.

### P2-07 · Starting and working can hide the goal and effective agreement — Medium
- **Trigger/code:** empty Learning-Off standalone Work skips overview; task view supplies an empty conversation, and computed first-prompt guidance is suppressed. Task detail otherwise shows its title, not an accessible task-specific brief/profile block. Sources: `src/view/shell/state.ts:127-134`, `src/view/pages/work/page.ts:238-261`, `src/view/components/task-layout.ts:78-168`, `src/view/conversation/conversation.ts:119-166`, `src/view/pages/work/preview.ts:8-17`.
- **Impact judgement:** after setup the user can lose the goal, driver/testing agreement and obvious first step, while the model still receives those details. Repeatedly visiting the whole Plan/Options is not the same as having a useful current reference.
- **Recommendation/dependency:** conditionally show a concise first-use cue and a direct, on-demand current goal/brief/effective-profile reference. Remove onboarding after it has served its purpose; don't pin the full brief permanently. Compact setup itself need not grow.
- **Runtime gap:** blank standalone entry under each driver, returning to a started task and narrow reference access.

### P2-08 · Persistent chrome competes with the work it should support — Medium
- **Trigger/code:** at width 96+ the Work panel defaults open, including empty Changes/Cards; Cards reserve 3–10 rows, Activity can pad its feed budget, and wrapped fixed actions/headers consume the remaining viewport. Opening a panel at narrower widths can replace chat. Sources: `src/view/pages/work/changes.ts:20-105`, `src/view/components/task-layout.ts:78-168`, `src/view/shell/frame.ts:100-164`, `src/view/components/activity.ts:34-121`.
- **Impact judgement:** useful conversation/diff/source can lose space to empty sections, repeated hints or restated guidance. The cost is source-confirmed; its severity at particular terminal sizes is not measured.
- **Recommendation/dependency:** conditionally collapse empty sections, reduce blank minimums and repeated legends, keep one current Next, and offer older handbacks/details on demand. Keep necessary scope/coverage warnings and native retry/compaction indicators. Share P1-07's cause, but the Work-specific inventory and recommendation are decided here; no predetermined full-width Activity redesign.
- **Runtime gap:** width/height/fold matrix, mouse/keyboard focus and changing live content.

### P2-09 · Inline review says toggle but only marks — Low
- **Trigger/code:** inline Changes shows r Toggle mark, while the manual navigator branch adds a mark and hides the reader; the modal branch can toggle a manual mark. Sources: `src/view/pages/work/changes.ts:50-55`, `src/view/pages/work/changes.ts:84-86`, `src/view/components/review/navigator.ts:161-176`.
- **Impact judgement:** the local hint promises a reversal that key does not perform there.
- **Recommendation/dependency:** say Mark reviewed in the inline branch, or deliberately redesign marking after evaluating its purpose. Different inline/modal mechanics are legitimate; don't erase exact comparison/approval distinctions for symmetry. Task 6 records the justified exception.
- **Runtime gap:** repeated marking, unmarked-only filtering and focus after reader close.

### P2-10 · Check my changes exposes an undisclosed editor prerequisite — Medium
- **Trigger/code:** user-driving guidance enables checking based on Work/cards/busy state, then `checkCards` unconditionally requires buffer_state. Even no configured editor produces a support/update/reconnect error. Sources: `src/view/pages/work/page.ts:44-48`, `src/app/session.ts:623-630`, `src/integrations/editor/connection.ts:49-66`.
- **Impact judgement:** a terminal-first user discovers an unavailable workflow only after choosing its apparent next step; reconnect is not a sufficient explanation when nothing was configured.
- **Recommendation/dependency:** disclose the capability prerequisite where the check is offered and provide a precise next safe route. If manual source discussion is offered, name it separately from a saved-buffer check. Do not bypass unsaved-buffer or stale-source guards. Only terminal availability/error presentation is in scope, not companion implementation.
- **Runtime gap:** absent/disconnected/unsupported editor, saved/dirty files and cancellation during the check.

### P2-11 · Setup has separate publication boundaries without a clear partial-result account — Medium
- **Trigger/code:** memory enablement precedes Work creation; Work is then saved before session activation. Setup resets its commit guard on an error, while post-create activation failure intentionally keeps the Work. Sources: `src/view/pages/work/setup.ts:58-63`, `src/view/shell/view.ts:240-300`.
- **Impact judgement:** a failed final step need not mean “nothing happened”. An explicitly consented user-wide memory choice can survive a later creation failure; activation failure can leave a usable saved Work. This is not an inferred privacy violation or proven runtime failure.
- **Recommendation/dependency:** make the committed result and safe retry/open-existing action explicit. Decide the clean publication boundary on its merits; don't present Cancel as a rollback after commitment or create duplicates on retry. Task 3 owns memory-consent policy.
- **Runtime gap:** injected creation failure after consent, native session cancellation/failure after save, and repeated final activation.

### P2-12 · Detach can leave historical evidence selected with no live continuation route — High
- **Trigger/code:** detach a Work with a selected Plan-task context, Learning Off and no standalone outline. Storage freezes the binding and retains selectedContextId; UI only clears selection/repicks. Task sources come from Plan/outline, and historical tasks cannot implement. Sources: `src/core/storage/workspace-store.ts:528-538`, `src/view/pages/work/actions.ts:109-117`, `src/app/workspace/queries.ts:156-177`, `src/core/work/lifecycle.ts:24-31`.
- **Impact judgement:** Detach appears to leave an independent Work, but its next prompt can fail with “Choose a live context” while the normal UI exposes no such context chooser. Evidence is retained, not corrupted.
- **Recommendation/dependency:** define the post-detach product state explicitly: a readable archive with a clear fresh-Work action, or an independent Work with an explicit live continuation context. Either is preferable to an unreachable instruction. Do not reuse historical implementation authority. Coordinate learning-history access with Task 3.
- **Runtime gap:** selected task versus general context, Learning On/Off, saved/active detach and subsequent prompt/retarget.

### P2-13 · Reopen task is offered before its closed-Plan prerequisite — Medium
- **Trigger/code:** a done task returns Reopen task before Plan eligibility is evaluated; storage rejects undoing completion on a closed Plan with `Reopen the Plan explicitly before reopening a task.` Sources: `src/view/pages/work/page.ts:30-35`, `src/view/pages/work/actions.ts:121-125`, `src/core/storage/workspace-store.ts:420-428`.
- **Impact judgement:** the visible next action is known to fail, and its needed alternative is not the leading Work action in that state.
- **Recommendation/dependency:** expose the actual prerequisite or replace the unusable action with a clear explanation/path. Re-evaluate the gate with Task 1's chosen closed-Plan semantics instead of mechanically preserving it; reopening one object must not silently reopen the others. Shared policy dependency P1-11/S17.
- **Runtime gap:** closed Plan plus completed task, finished Work as well, and stale/cancelled reopening.

## 5. Shared findings and decisions, not duplicate defects

| Canonical anchor | Work exposure and recommendation | Owner/dependency |
| --- | --- | --- |
| P1-06 / explicit acceptance | Handback, review marks, card checks, Plan-task acceptance and Work finishing remain distinguishable concepts. P2-02 identifies the Work action's undisclosed shared scope. | Task 2 specifies delivery; Task 6 compares language. |
| P1-07 / composition | Work actually uses lane-scoped Activity, a full-width footer and driver-dependent panels. Empty panel/minimum-row costs are P2-08, not inferred from the Plan screenshot. | Task 2 owns necessity/placement recommendations; Task 6 compares. |
| P1-08 / order and identity | Overview follows task-source order; Learning adds preview/Skip ahead, while ordinary Work permits other selections. Numeric-ID “comes after” explanations and the desired out-of-order warning must follow the actual order. | Task 1 owns reorder capability/policy; Task 2 supplies downstream consumers. |
| P1-09 / native session terminology | Setup and adoption still mix conversation/session wording for native Pi. Genuine Work/card conversation threads can remain conversations. | Shared naming fix, not a separate P2 defect. |
| P1-11 / S17 | Finish Work then optional Close Plan is two commitments. Current Plan closure blocks existing delivery and lacks the requested selective optional sibling closure. The user chose that active attached Work may continue after Plan closure; this has not been implemented. Exact Work-closing mechanics still need design. | Task 2 supplies finish-flow assessment; don't duplicate the existing canonical finding or invent bulk semantics. |
| P1-11 / S20 | Unresolved interruption feedback should stay compact until resolved/dismissed, with details on demand; a new request alone is not resolution and no retry is automatic. Current expiring Activity failure is not that policy. | Task 4 designs shared recovery, retaining W15/W16 exposure. Final Activity/Next layout remains unselected. |

## 6. Runtime/interaction gaps — not executed

These are validation needs, not new tasks, tests or requests for another user-led walkthrough.

| Gap | What must be distinguished |
| --- | --- |
| R01 | Active/queued same-task browsing versus an intentional execution-scope switch; native-agent, controller and visible-status outcomes after cancellation. |
| R02 | Canonical completion across linked Work, local standalone acceptance, in-flight source-effect guards and stale requests. No claim of cross-process immediate abort. |
| R03 | Every task row with another task running/queued, multiple paused/handed-back contexts, saved views and canonical completion/reopening. |
| R04 | Current/new/previous session, delayed discovery, foreign switching, cancelled adoption and held native text/images without overwriting newer drafts. Source guards are not a full live UI check. |
| R05 | Fresh standalone under each driver, goal/profile/brief discovery after task opening, empty route/outline and on-demand context return. |
| R06 | Inline versus modal review, missing/partial comparisons, changed-since snapshots, local fallback, repeated marks and reader/filter/handback focus. |
| R07 | width 38/64/80/95/96/130 and short/normal heights; remembered folds, panel replacing chat, wrapped footer, live Activity and editor IME/focus. No measured layout acceptance is claimed. |
| R08 | Blocker acknowledgement/continuation, tool refusal, interrupted questions/checks, hidden/off Pair and notice resolution/dismissal. No stale automatic retry. |
| R09 | Missing editor, disconnected/unsupported buffer-state capability, dirty versus saved source, and late check cancellation. Companion protocol internals are out of scope. |
| R10 | Failure between consent, publication and activation; retry must explain what exists and avoid duplicate Work. |
| R11 | Detach/reopen/finish/close/delete combinations, including a detached historical selected context and a completed task on a closed Plan. |

## 7. Evidence and handoff

### Current source index

Ranges describe the inspected snapshot; they are navigation aids, not runtime results.

| Key | Locations |
| --- | --- |
| C01 | `src/view/components/library.ts:13-156`; `src/view/pages/projects/selector.ts:28-37` |
| C02 | `src/view/pages/work/setup.ts:1-156`; `src/view/shell/view.ts:240-300`; `src/core/storage/workspace-store.ts:368-379` |
| C03 | `src/view/pages/settings/profile.ts:11-76`; `src/view/pages/settings/options.ts:13-109`; `src/core/work/profile.ts:18-33`; `src/view/pages/work/preview.ts:8-17` |
| C04 | `src/view/shell/view.ts:183-212`; `src/view/shell/view.ts:445-525`; `src/integrations/pi/prompt.ts:15-112` |
| C05 | `src/view/shell/presentation.ts:22-69`; `src/view/shell/state.ts:119-134`; `src/view/shell/view.ts:345-449`; `src/view/shell/view.ts:730-790` |
| C06 | `src/view/pages/work/page.ts:59-184`; `src/view/pages/work/page.ts:238-262`; `src/view/shell/view.ts:210-239` |
| C07 | `src/app/session.ts:381-489`; `src/app/session.ts:506-539`; `src/core/work/lifecycle.ts:16-36`; `src/app/requests/run.ts:23-144` |
| C08 | `src/core/work/status.ts:1-24`; `src/core/work/presentation.ts:19-28`; `src/app/session.ts:563-590` |
| C09 | `src/view/pages/work/page.ts:18-57`; `src/view/pages/work/page.ts:211-221`; `src/view/pages/work/actions.ts:26-158` |
| C10 | `src/app/session.ts:623-630`; `src/integrations/editor/connection.ts:49-77` |
| C11 | `src/view/pages/work/changes.ts:20-105`; `src/view/pages/work/cards.ts:17-175` |
| C12 | `src/view/pages/work/review-actions.ts:12-86`; `src/view/components/review/navigator.ts:33-195`; `src/view/components/review/navigator.ts:198-304`; `src/app/reviews.ts:24-106` |
| C13 | `src/view/components/task-layout.ts:21-170`; `src/view/shell/frame.ts:25-54`; `src/view/shell/frame.ts:100-164`; `src/view/shell/frame.ts:218-282`; `src/view/pages/learning/page.ts:148-172` |
| C14 | `src/view/conversation/activity.ts:8-87`; `src/view/components/activity.ts:34-121`; `src/view/conversation/conversation.ts:37-65`; `src/view/conversation/conversation.ts:119-166`; `src/core/work/history.ts:47-64`; `src/app/conversation.ts:205-224`; `src/app/conversation.ts:284-286` |
| C15 | `src/core/storage/workspace-store.ts:416-460`; `src/app/workspace-runtime.ts:92-127`; `src/core/work/lifecycle.ts:16-36` |
| C16 | `src/view/shell/view.ts:302-341`; `src/view/shell/view.ts:564-568`; `src/app/workspace-runtime.ts:96-127` |
| C17 | `src/core/storage/workspace-store.ts:528-538`; `src/app/workspace/queries.ts:156-177`; `src/view/pages/work/actions.ts:109-125` |

### Inspected fixtures, not run

- `test/work-setup.test.ts`: creation matrix, compact setup, cancellation, memory/Plan revision refusal, session choice and read-only learning setup.
- `test/work-next.test.ts`: task selection versus Start, route boundaries and skip-ahead navigation.
- `test/work-ui.test.ts`: handbacks, snapshots, review, explicit acceptance and constrained-size assertions. Its expectations are not accepted as current behaviour or preferred UX; notably the review-warning expectation is absent from the current Continue handler.
- `test/session-choice.test.ts`: passive browsing, explicit adoption, held text/images, cancellation and stale destination refusal.
- `test/lifecycle.test.ts`: Pair on/off, pending UI cancellation, queue withdrawal and native prompt preservation.
- `test/work-preview-regressions.test.ts`: passive saved handbacks/local review and invalid request scope. The filename does not impose a regression-preservation requirement.

### Document checks and evidence not claimed

Read-only document validation checked 26 state IDs, 24 inventory IDs and their state mappings, 13 finding IDs/priorities, 11 runtime-gap IDs, 17 source groups, 103 existing/in-bounds source-range references (83 distinct), fixture paths and whitespace. These checks establish report integrity, not application behaviour.

No project test suite, typecheck, app launch, live model journey, editor walkthrough or measured terminal interaction was run for this audit. Historical acceptance ledgers and the earlier question-fix test results are not current Work-audit results. The earlier user-reported cancellation incident has a separate report; its historical initiating action remains unproven. No new Work-specific user observation is substituted for source evidence here.

### Handoff

- **Task 3:** route/path teaching, memory consent and saved learning evidence; use W05/W08/W14/W23/W24/W26 without redoing Work's delivery inventory.
- **Task 4:** shared session/draft/focus/Options/capability/error/recovery mechanics, especially P2-01/P2-05/P2-10 and the agreed S20 notice. Keep each exposing Work state attached to the shared issue.
- **Task 6:** compare the state/inventory decisions and canonical shared anchors across audits; do not postpone Work necessity/placement decisions to that pass. Inline/manual versus modal review and saved-versus-active adoption are potentially justified differences, not automatic inconsistency defects.
- **Task 5:** after audits 1–4 and consistency pass 6, propose bounded fixes from selected findings. No fixes or tasks have been automatically added here; greenfield proposals need not preserve existing flows just because they exist.

The Task 2 deliverable is this state map, element inventory, 13 findings and explicit evidence/validation limits. Acceptance and any future implementation remain separate.
