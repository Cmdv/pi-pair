# Learning Lessons acceptance — Task 10

Recorded **2026-11-29**, against base **`037034d`** plus this acceptance change, using Node **26.5.1**, npm **11.17.0** and Pi SDK/TUI **1.5.0** on macOS.

**Current production flows passed the scripted acceptance sweep; the full existing test suite is not green. Interactive editor/model acceptance remains unverified.** This is not a release declaration or user acceptance.

Scope follows `ux-audit/lessons-page/PORT.md` §7–8 and all 15 screenshot states (01–12, including 05b–d). At the user's request, no regression tests were added or existing tests rewritten. Old development Work/Plan data is disposable; no migration, database reset or deletion was needed. Unrelated local scripts and audit assets were left untouched.

## Current production results

These checks use the actual Pi tools, Work/context ownership, SQLite persistence, reader and editor bridge fixtures—not the demo renderer, fake save/grade keys or directly seeded native paths. The model is scripted, not a live LLM. Temporary acceptance scripts were not added to the repository.

| Check actually run | Result |
| --- | --- |
| `npm run check` | **PASS** |
| `npm test` | **FAIL: 1,131 passed / 33 failed / 1,164 total**, no cancellation or skips; 68.2 seconds |
| Fresh task-based native production flow | **PASS**: actual reasoning → plan → Read/Code → two independent Tries and two Questions → explicit gate/Next → Write lesson → final task completion; Work stays open |
| Fresh goal-led walkthrough | **PASS**: no invented Task page/completion, reading-only Next, appended Step stays new through restart until viewed, scoped chat and per-Step scroll restoration |
| Cold restart | **PASS**: path, check outcomes and canonical history preserved; reopening starts no request; resuming respects the session-choice prompt |
| Every PORT state × 100×30 and 120×40 × dark/light | **PASS: 60 production renders**, including source-open, wrong/correct feedback, folded panes, scoped chat and default-Cancel no-editor modal; Activity, action bar and real Pi prompt remain separate |
| Existing editor/saved-change/ownership/Build cases within the full suite | **PASS**: clean, dirty, save-then-type, incomplete replies, missing capability, timeout/disconnect, explicit one-check disk consent, publication/settlement races, named-file watcher teardown, unread/history scope and Build interval cards |
| `git diff --check` | **PASS** |

The sweep found and fixed real production gaps: fresh plans still entered the legacy model; untaught native Lessons lacked a preparation action; the reader lacked explicit task completion; and answered Question feedback could fall out of view after resizing. New plans now author native Lessons, checked preparation may span calls without permitting unchecked Next, and resize keeps the selected Step and its feedback visible without resetting normal reading scroll.

### Existing-suite failures retained

The 33 failures were inspected rather than hidden or used to weaken production guards:

- `acceptance` (3): former automatic advancement after Question submission.
- `guided-walkthrough` (6), `learning-route` (4), `lesson-flow` (2), `lesson-path-lifecycle` (5): former Journey/path shape, old teaching payloads or inline Cards reader.
- `history-lifecycle` (2), `lesson-setup` (1): Check pressed without selecting the Try or awaiting saved-byte availability.
- `keys-help` (3), `learning-focus` (3): former action keys and Cards focus/layout.
- `lesson-model` (1): former rejection of incremental checked Read teaching; the check requirement now guards explicit Next.
- `variation-gallery` (3): unrelated local gallery scripts call legacy `linkCode` without the current owning taught code Step.

These remain real failing checks, not a passing regression run. No tests were removed, skipped, updated or added for this task.

## Interactive environments not verified

| Environment | Actual limit |
| --- | --- |
| VS Code | Application installed; no isolated interactive editor/companion walkthrough performed |
| Emacs | Application and GNU Emacs 29.4 available; batch bridge/integration tests passed, but no interactive walkthrough performed |
| Zed | No application/CLI found; no-companion policy exercised through the actual no-bridge flow, not a live Zed session |
| Terminal editor | Vim 9.1 available; no interactive scratch-editor walkthrough performed |
| Live model | No live model exchange; scripted real-SDK/tool requests only |

A configured bridge environment is not proof of a safe scratch project. This run did not open or edit the user's buffers. Interactive VS Code, Emacs, Zed and terminal-editor acceptance is **unverified**, not passed.

Local temporary logs: `/tmp/pi-pair-task10-final-tests.log`, `/tmp/pi-pair-task10-production.log` (all 60 frames), and `/tmp/pi-pair-task10-goal.log`. These are inspection artifacts, not durable test fixtures.

---

## Historical JSON Work ledger — Task 8

**Automated integration passed; live terminal/model/editor acceptance is pending.**
This is historical evidence for the JSON-backed Work/Plan implementation, not
acceptance of the later SQLite storage switch or a release declaration. A pending
row is not a pass. User acceptance and a Git commit remain separate.

Subsequent Work-home update: the former Work **Closed** state is now **Finished**
(including saved records); Plan closure is unchanged. Collection profile controls
are removed, **This session** is highlighted, and compact **All / Open / Finished**
plus **Learning: Any / On / Off** replace the old filters. References to closed
Work/profile expansion below describe the earlier acceptance run, not today's UI.
The focused update passed TypeScript checking and 133 navigation, view, storage,
lifecycle and integration tests; it is not a new full-suite or live acceptance run.

## Revision, environment and isolation

Recorded **2026-11-02**, against checkout base **`430813f`** plus the flat-storage
follow-up. The original Task 8 changes and greenfield **v1 normalization** are now
in that base. Implemented prerequisites
were checked in the current source, not inferred from approved briefs: workspace
storage/runtime, unified profiles, existing learning engines, independent
collections/routes and the guarded append coordinator.
Task 7 is `4274a06`, Task 6 is `c49bc6f`, Task 5 is `4e30078`.

Relevant runtime changes and format normalization:

- `src/view/view.ts`: compare saved canonical content for **presentation-only**
  underlay reuse instead of fresh projection object identity. External changes
  still invalidate it; no permission/request binding uses this cache.
- `src/core/conversation.ts`: retain validated Work/context/Plan display IDs in
  restored tool activity, but no Run, approval, queue, step or execution grant.
- `src/index.ts`: a later queued Run no longer blocks replay of an earlier queued
  input. Captured-binding refusal still precedes delivery; no authority refresh.
- At this run, the workspace was the first, unreleased **version-1** envelope at
  `.pi/pi-pair/state.json`; the editor bridge's hello and capability handshake
  also use **version 1**, with payloads in `protocol/v1.schema.json`. Unsupported
  versions fail closed. The unused combined-record store and its three tests were
  removed; pure Plan/Work algorithm projections remain. Existing development
  records were left untouched: no fallback reader, conversion or migration.
- The flat-storage follow-up removes the version directory, retains JSON
  `"version": 1`, and tests that manually relocated records preserve all identities
  and evidence. Nested version directories are neither loaded nor rewritten;
  root/managed-directory symlink, locking and publication checks remain in place.
- Current-contract fixtures and cross-feature tests, public docs and the backend
  documentation file list. No dependency version or lockfile change. Restart Pi
  and reload the updated editor companion together before live walkthroughs.

The unrelated `.gitignore` edit, development records, local handoff/investigation
files and global configuration were not reset. Tests create temporary projects,
sessions and isolated configuration; memory cases isolate the user-data directory.
No live global memory was enabled. No credentials, tokens or unrelated source
are included in this ledger or its recorded summaries.

| Field | Actual automated environment / boundary |
| --- | --- |
| Host | macOS, Darwin arm64 |
| Minimum runtime | Node **22.19.0**, obtained in an ephemeral npm-exec installation; repository dependencies unchanged |
| Other runtime | Node **26.5.1**, npm **11.17.0** |
| Pi | CLI **1.4.0**; installed SDK and TUI **1.4.0**, exact peer/development pins verified with `npm ls` |
| Model | Local provider `pair-fixture`, model `fixture` (`test/fixtures/contract-model.ts`); scripted callbacks, **no network or real LLM** |
| Terminal | Deterministic real-Pi component/TUI input fixtures; layout cases include widths **38/42/64/80/130** and heights **12/16/24/30**. Not an observed interactive terminal. |
| Editor | Authenticated transport and controlled `buffer_state`/source/diff fixtures, plus batch Emacs checks; **no fresh configured graphical-editor walkthrough** |
| Live model identity | **Not collected: no live model exchange was performed.** |
| Live terminal/editor versions and dimensions | **Not collected: no isolated live walkthrough was performed.** Existing bridge environment variables do not establish a scratch-project connection. |

## Commands and artifacts

All current command results below were run by the assistant, not reported by the
user. Logs are local temporary artifacts; the result summaries here are the
persistent evidence record. No test count from an older design is a requirement.

| Artifact | Command / observed result |
| --- | --- |
| **A22** | After flattening storage paths, under verified Node **v22.19.0**, `npm run check` passed; `npm test` passed **651/651**, 0 failed/cancelled/skipped, **83716.975125 ms**. Logs: `/tmp/pi-pair-flat-node22-check.log`, `/tmp/pi-pair-flat-node22-tests.log`. |
| **A26** | After flattening storage paths, under Node **v26.5.1**, `npm run check` passed; `npm test` passed **651/651**, 0 failed/cancelled/skipped, **73723.709708 ms**. Logs: `/tmp/pi-pair-flat-node26-check.log`, `/tmp/pi-pair-flat-node26-tests.log`. |
| **P** | Backend documentation manifest/artifact inspection is recorded below. No registry publication or new installed-host live acceptance is implied. |
| **D** | Final documentation/link/whitespace review is recorded below. Tests do not themselves verify prose or live usability. |

The minimum-runtime command used a temporary PATH, not a dependency/config edit:

```sh
NODE22="$(cd /tmp && npm exec --yes --package=node@22.19.0 -- node -p process.execPath)"
(
  export PATH="$(dirname "$NODE22"):$PATH"
  node --version  # v22.19.0 was observed, not inferred from a directory name
  npm run check
  npm test
)
# Original shell PATH: v26.5.1
npm run check
npm test
```

These are full root commands, not a selected passing subset. Final prose,
packaging evidence and this ledger may be recorded afterward; they do not change
the tested runtime/test sources. The current native/backend/editor acceptance
boundary is explicit below.

## C01–C18 trace

**Passed — automated** means the stated code/fixture observations passed in both
A22 and A26. It does not promote an observation to a real-model or live-editor
result. Every row gives a procedure, expected invariant, observed result, status
and artifact/source pointer. C17 is deliberately pending.

Later setup change: completing creation with Learning On now starts read-only
route setup in the chosen conversation, with or without a Plan. C04/C10's passive
creation observations below describe the earlier runs, not this exception.
Browsing, restoration and profile edits stay passive; route acceptance and task
starts remain explicit. See [Work setup](work-setup.md) and `test/work-setup.test.ts`.

| Invariant / procedure | Expected result | Observed result | Status | Artifact / proving tests |
| --- | --- | --- | --- | --- |
| **C01 Identity** — create Plan alone, two linked Works and standalone Work; compare records and foreign references. | Independent UUIDs, titles, profiles and contexts; one canonical task collection; no sibling evidence transfer. | Fresh round trips and cross-feature sibling comparisons pass; invalid owner/context/step references refuse. | **Passed — automated** | A22/A26; `test/workspace-store.test.ts`, `test/workspace-evidence.test.ts`, `test/acceptance.test.ts` |
| **C02 Publication** — inspect the common writer/lease path, inject pre/post-replacement faults, race guarded writes. | Old or whole new envelope; no half-link, stale overwrite, lock theft or replayable postcommit failure. | First-link and append fault probes, actual rename failure, lease/guard/symlink/corruption checks pass; narrow create/detach round trips and compatible history preserve siblings. Projection failures return committed warnings. | **Passed — automated** | A22/A26; `test/workspace-store.test.ts`, `test/workspace-append.test.ts`, `test/runtime-lifecycle.test.ts` |
| **C03 Used Plan** — first link, detach/delete, try ordinary definition replacement. | Permanent first-use latch; definitions/answers/hashes retained; acceptance distinct from editing. | Used definitions remain read-only after links disappear; guarded append alone can add complete tasks. | **Passed — automated** | A22/A26; `test/workspace-store.test.ts`, `test/append-tasks.test.ts` |
| **C04 Passive restore/start** — create/select/browse, restore actual Pi sessions and render saved tool rows. | No hidden turn; stopped restoration restores display, never live execution/queues/read proofs. | Startup/flag/restore counts and before/after records pass; saved write/edit rows retain Work/context display provenance; explicit activation remains required. | **Passed — automated** | A22/A26; `test/acceptance.test.ts`, `test/conversation-restore.test.ts`, `test/lifecycle.test.ts` |
| **C05 Participation** — open task/learning, then append and inspect captured scope/queue. | No implicit Begin, added-task pickup, scope expansion or Work selection change. | Passive selection and append leave participation/selection/queue unchanged; actual delivered/queued implementation bindings become stale, not enlarged. | **Passed — automated** | A22/A26; `test/work-navigation.test.ts`, `test/workspace-append.test.ts`, `test/runtime-lifecycle.test.ts` |
| **C06 Stale delivery/waits** — hold model/editor/dialog responses across profile, relationship, lifecycle and ownership changes; contend source effects. | Old writes/settlement refused; executing effects prevent partial revocation until drained; no reopen revival or rebase. | New cross-feature late profile/detach/pause-resume cases compare all Works/source; effect-admission, ownership and post-wait suites pass. | **Passed — automated** | A22/A26; `test/acceptance.test.ts`, `test/runtime-lifecycle.test.ts`, `test/append-tasks.test.ts`, `test/permissions-gate.test.ts` |
| **C07 Endpoints** — deliver report, accept canonical task, finish Work/path separately; submit incorrect answer then Continue. | No model/test/answer auto-acceptance or fabricated learning/Plan closure. | Report/acceptance/path/Work remain distinct; learning continues after delivery acceptance, including the differently profiled sibling case. | **Passed — automated** | A22/A26; `test/acceptance.test.ts`, `test/work-navigation.test.ts`, `test/lesson-grade-lifecycle.test.ts`, `test/workspace-store.test.ts` |
| **C08 Closure** — skip/cancel/accept separate Plan-close choice; test queued/executing/closed eligibility. | Only explicit Plan closure; no sibling finish or automatic reopen; eligible learning remains available. | Lifecycle/closure choices and closed-Plan learning pass; stale requests cannot revive after reopen. | **Passed — automated** | A22/A26; `test/work-navigation.test.ts`, `test/runtime-lifecycle.test.ts`, `test/lesson-path-lifecycle.test.ts` |
| **C09 Detach/delete** — retain history/provenance, reject Plan deletion with any link, explicitly detach, relink/delete. | No cascade; historical references grant nothing; closed siblings still block deletion. | Cross-feature canonical acceptance/history/provenance equality and fresh historical-context checks pass, including closed-link refusal and independent memory retention. | **Passed — automated** | A22/A26; `test/acceptance.test.ts`, `test/item-delete.test.ts`, `test/workspace-store.test.ts`, `test/memory-ui.test.ts` |
| **C10 Setup/profile** — both drivers × Off/Explain/Checked; edit goals, cancel, change current/default scopes and TDD. | No hidden turn/classification/goal approval or memory opt-in; preferences retained and current changes invalidate old grants. | Real-Pi setup/Options cases and saved-profile comparisons pass; standalone/non-code setup and defaults isolation are covered. | **Passed — automated** | A22/A26; `test/work-setup.test.ts`, `test/lesson-setup.test.ts`, `test/acceptance.test.ts` |
| **C11 Journey** — reuse paths/probes, stable shuffled question, one Submit, feedback/repair/Continue and pause/resume under both drivers. | Hidden keys before submission; no retry/mastery fabrication, unchecked checked advancement or authorship substitution. | Conceptual/mixed paths and actual answer/evidence comparisons pass; Model delivery is not learner-code evidence. | **Passed — automated** | A22/A26; `test/acceptance.test.ts`, `test/lesson-flow.test.ts`, `test/lesson-path-lifecycle.test.ts`, `test/lesson-grade-lifecycle.test.ts` |
| **C12 Source settlement** — hold provisional code checks across source, card, owner, path/profile, stop and editor changes; then explicit Next. | Only exact owning settlement publishes a pass; no configured-editor fallback; code-free work needs no source. | Saved-source/editor/guidance guards and independent Next pass; stale/dirty/missing-capability/disconnected checks refuse. Pure conceptual journeys create no code cards/results. | **Passed — automated** | A22/A26; `test/lesson-code-lifecycle.test.ts`, `test/history-lifecycle.test.ts`, `test/acceptance.test.ts` |
| **C13 Memory** — default Off, review actual eligible evidence, reject/edit/save, bounded exact recall; mutate consent/content/location. | No model-code achievement, inferred independence, stale snapshot refresh or automatic enable/save. | Both-driver proposal/recall, unknown assistance, explicit contribution attribution, ≤6 dated observations and deletion/Forget boundaries pass in isolated homes. | **Passed — automated** | A22/A26; `test/lesson-memory-lifecycle.test.ts`, `test/memory-recall-lifecycle.test.ts`, `test/memory-ui.test.ts`, `test/lesson-memory.test.ts` |
| **C14 Lists/routes** — all badge/filter states, canonical totals, rename/search/refresh/delete, keyboard/mouse/Unicode sizes and late sibling reply. | Readable stable owner-ID routes/focus; current On/Off filter; passive browsing never changes owner. | Wrapped rows/profile expansion, paused-under-Off, linked counts including closed Works and captured reply ownership pass at fixture sizes. | **Passed — automated** | A22/A26; `test/library-navigation.test.ts`, `test/routing.test.ts`, `test/view.test.ts`, `test/conversation-selection.test.ts` |
| **C15 Append parity** — Plan action, Work chat and actual bound tool × both drivers × single/shared × open/closed; zero/all-status links. | One finalized approved batch, one shared-impact consent where needed, preserved tasks/hashes/goal/Works; no execution gain. | 24 surface-matrix cases plus zero/finished/closed-link proofs pass; scope/binding/whole-Work equality and durable IDs verified. | **Passed — automated** | A22/A26; `test/append-tasks.test.ts`, `test/workspace-append.test.ts` |
| **C16 Append refusal/races** — hold consent/editor wait; change exact links, owner/Plan, payload, dirtiness/capability; cancel/deny; inject faults/effect contention. | Stale/refused batch saves nothing; no fallback retry; committed warning is not safe to repeat. | Equal-count link replacement, origin/target guards, malformed SDK attempts, real abort cancellation, editor waits and source drainage pass; cross-feature closed append changes only Plan or refuses. | **Passed — automated** | A22/A26; `test/acceptance.test.ts`, `test/append-tasks.test.ts`, `test/workspace-append.test.ts` |
| **C17 Real interaction** — observed actual Pi keyboard/mouse, narrow/short terminal, real teaching and saved/dirty configured-editor flow. | Reachable controls and persisted ownership agree with UI and underlying gates. | Not performed. Scripted provider, TUI input fixtures, batch Emacs and controlled bridge results are not substitutes. See separate live blockers below. | **Pending — live access/observation** | No live transcript/screenshot/result claimed; L1–L4 below |
| **C18 Ledger/docs** — reconcile current source, tests, versions, expected/observed outcomes, public docs and package contents. | Every row has evidence or explicit blocker; no inherited baseline/live/minimum-version claim. | This trace records both fresh full passes, discovered fixes, current metadata and unperformed live cases; docs distinguish implemented behavior from acceptance. Final package/doc checks are recorded below. | **Passed — ledger recorded**, with C17 pending | A22/A26, P/D below; this document and current README/Work UI/memory/permission/editor guides |

## Separately required live walkthroughs

**No L-row is accepted.** A real, visually observed interaction in an isolated
scratch project is needed; the current API session cannot establish keyboard,
mouse or configured graphical-editor behavior. No live project/global settings
were modified merely to manufacture evidence. An existing bridge endpoint is
not evidence that it is safely scoped to such a scratch launch.

| Live procedure | Expected / record after interaction | Observed result, status and exact blocker |
| --- | --- | --- |
| **L1 Actual Pi terminal — keyboard and mouse** | Create fresh Plan and differently profiled Works; passive browse, explicit start/continue/cancel; finish/accept/close separately; restore stopped. Compare persisted records and late reply owner. Record actual Pi/Node/model/terminal identity. | **Pending.** No isolated, visually observed real terminal session with human keyboard/mouse input was available through this agent interface. Input-injection/component fixtures passed, but no live transcript is claimed. |
| **L2 Narrow/short terminal** | Repeat creation, filters/profile expansion, questions, decisions and footer navigation at measured small and large dimensions; no unreachable actions. | **Pending.** No observed physical terminal resize/mouse walkthrough; fixture dimensions above are automated only. Capture actual dimensions and sanitized screenshots/records when performed. |
| **L3 Real model teaching/assessment** | At least one genuine conceptual reasoning/feedback exchange plus eligible source practice where relevant; compare actual evidence, authorship and explicit advancement. Record provider/model identity and non-secret settings. | **Pending.** No real provider exchange was invoked or observed. The scripted `pair-fixture/fixture` responses cannot establish model teaching quality or behavior. Use a deliberately chosen live model in the isolated session, without publishing credentials. |
| **L4 Configured editor saved/dirty** | Launch the actual companion into the scratch project; inspect saved-code checks/Next and exact read-only diff decisions; then dirty buffer, disconnect/cancel and refuse without editor-free fallback. Record editor/version, bridge mode, terminal, timing and before/after source. | **Pending.** No freshly isolated configured graphical-editor connection was exercised. Current bridge environment alone is insufficient and was not used to operate on unrelated development buffers. Existing Emacs/Ghostel preview limitation also needs observation. |

Emacs/Doom + Ghostel and VS Code need their **own** actual version/connection
records; one integration passing cannot accept the other or Linux/Windows.
Zed has no implemented companion and no acceptance claim. No tmux/native-platform
walkthrough is implied. Do not replace missing records with a new Work to make
restoration appear successful: restore is intentionally stopped, then requires
explicit activation and fresh eligible requests.

## Failures found and reruns

The first bounded fresh baseline was **660 tests: 609 passed, 50 failed, 1 cancelled**
(`/tmp/pi-pair-task8-baseline.log`). Most failures used obsolete combined identities,
unawaited settings, implicit starts or old menus. Those fixtures were replaced or
adapted to current contracts, not maintained as a legacy regression matrix.

Three genuine integration defects were corrected and covered:

1. Projection reference comparison prevented static underlay reuse. Current
   `test/prompt-render.test.ts` verifies identity reuse and external-save,
   geometry/theme/navigation invalidation without changing authority.
2. Restored tool rows lost Work/context display IDs and vanished under correct
   owner filtering. `test/conversation-restore.test.ts` now checks real-Pi restored
   writes/edits, stopped state and captured-context separation, plus invalid
   metadata refusing ownership. No execution state is restored.
3. Multiple queued inputs could block each other's replay. The three-home queue
   case in `test/shell.test.ts` now verifies actual delivered SDK messages and
   channel ownership. Stale Plan/profile/context checks remain mandatory.

Intermediate failures are not hidden: `Error: Timed out waiting for all queued
replies delivered` exposed the queue defect. Another fixture expected
`captured Plan changed` instead of the actual `The captured Plan revision changed.
Make a fresh explicit request; a reopened record does not revive this request.`
The initial minimum-Node full run was **652/653**, with an assessment fixture
reading its result before asynchronous dispatch (`undefined` versus `false`).
Waiting for the actual assessment tool result fixed that fixture; the focused
minimum-runtime history suite passed **14/14**, then the pre-normalization Task 8
full suites passed **653/653** on both runtimes. Logs: `/tmp/pi-pair-task8-updated-2.log`,
`/tmp/pi-pair-task8-shell-final.log`, `/tmp/pi-pair-task8-node22-tests.log`,
`/tmp/pi-pair-task8-node22-history.log`. These failed runs are diagnostic history,
not current passes.

Older 584/588-test counts, seeded native-module fixtures, previous installed-host
probes and package results are historical only. None supplies a missing live
result, minimum-runtime check or fresh installed-artifact result for this tree.
The test count changed because obsolete fixtures were replaced, not to meet an
inherited numerical baseline. The subsequent v1 normalization removed three
unused combined-store tests and added one strict wire-version regression,
leaving **651**. Its first focused run found only a new test's non-canonical macOS
`/var` path expectation; using the store's canonical root corrected it. Both
post-normalization full runs passed 651/651. The subsequent flat-path change
replaced the removed directory level's symlink case with a manual-relocation
regression, so the total remains **651**. Its focused storage/runtime suite passed
**66/66** (`/tmp/pi-pair-flat-focused-tests.log`). A22/A26 are fresh full runs after
flattening, including Emacs and composed VS Code bridge checks, not inherited
results.

## Package and documentation checks

**P — Passed, artifact inspection.** Ran `npm pack --json --ignore-scripts
--pack-destination "$PACK_DIR"` into a temporary directory and inspected the real
archive: **164 entries**, **22 required public files present**, **0 missing** and
**0 forbidden development/private artifacts**. The seven Work/Plan
contract, storage/runtime/setup, learning/navigation/shared-append guides are
included. Local Pair/Git data, dependencies/tests, experimental UI, VSIX/bundle/log
files, handoff/smoke files and the local permission-freeze investigation are not.
Archive metadata and its temporary location are recorded in
`/tmp/pi-pair-flat-pack.json` and `/tmp/pi-pair-flat-pack-directory.txt`.
The current archive includes `protocol/v1.schema.json` and the flat workspace
storage path, with no retired schema or combined-record storage module.
The archive is regenerated after this evidence entry; its size/digest stay in
external metadata to avoid a self-referential ledger hash.

**D — Passed, local documentation checks.** Reviewed the changed public guides
against current source, fixture observations and the explicit live blockers.
Checked **16 shipped Markdown files**, **70 local links/heading targets**, balanced
code fences, `git diff --check` and `git diff --cached --check`: no errors.
External URLs were not fetched. No backend install, registry release or
installed-host walkthrough is claimed by P or D.

**V — Passed, prior v1-normalization VS Code artifact checks.** The editor
transport is unchanged by the backend-only flat-path follow-up; these artifact
checks were not rerun for that follow-up. Ran the companion's
`check`, `build` and `package -- --out <temporary-path>` scripts. The **19-entry**
VSIX's emitted CommonJS bridge uses v1 for authentication and handshake; an
isolated loopback round trip with the current backend accepted v1, rejected an
unsupported version before method access, and completed a harmless method call.
The companion deliberately compiles shared transport code, not the backend JSON
payload schema. An initial inspection incorrectly required that unused schema in
the VSIX; inspecting and exercising its actual emitted bridge passed. Artifact:
`/tmp/pi-pair-v1-vsix.8RCp6d/pi-pair-vscode-0.1.0.vsix`; build log:
`/tmp/pi-pair-v1-vsix-package.log`. This is not a VS Code host or L4 acceptance.

## Known limitations

- The focus-sensitive Emacs/Ghostel permission-preview freeze remains unresolved;
  no current root cause or live fix is established. Historical preview timing
  and headless cache tests are not terminal paint or editor acceptance. If it
  recurs, stop repeated approval attempts and collect sanitized stage timings,
  focus, connection/editor versions and source state. The user's local
  investigation is intentionally not distributed in the npm artifact.
- Expected-editor buffer/capability/timeouts fail closed; do not disable guards
  to turn a blocked walkthrough into a pass. A preview is not permission.
- Process-crash atomic local publication is not fsync/power-loss durability,
  network-filesystem locking, a hostile-writer sandbox or Windows ACL acceptance.
- Learning observations and successful code are not proof of lasting mastery,
  independent authorship or measured learning improvement.

See [Work UI](work-ui.md), [learning memory](learning-memory.md),
[permissions](permissions.md), [storage](workspace-storage.md) and the
[contract matrix](work-and-learning-contract.md#10-downstream-acceptance-matrix)
for implemented boundaries and the expected invariants behind this record.
