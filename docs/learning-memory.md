# Cross-project learning memory — reviewed observations and controls

Private persistence, explicit controls, reviewed Work-learning proposals and
conservative concept/context teaching retrieval are implemented for either driver.
Memory is on by default, but a saved Off preference stays off. Learning On does
not override it, and enabling memory never saves observations automatically. See [Work learning](work-learning.md). Historical observations
calibrate probes and connections; they do not certify understanding. Native
editor/OS and real-model acceptance remain separate checks in the
[current evidence ledger](acceptance.md); deterministic model/bridge fixtures
are not live acceptance.

## Defaults, controls and locations

Open **Options → 4 · Learning memory → Manage memory**. With no saved preference,
memory is enabled; an explicit Off preference is preserved. Creating Work with
Learning On while memory is off asks **Enable memory** or **Keep memory off**.
Either choice creates the Work; keeping memory off still allows local learning.
Back and Cancel leave the preference unchanged. Enabling applies user-wide, not
just to this Work, and uses the displayed location and current memory revision.
A stale confirmation is refused rather than enabling a changed record.

Merely opening Options/inspecting an absent record creates no data. Controls are available with mouse and keyboard; typed paths use Pi's native
prompt, preserve its existing draft, and are literal text rather than model turns.
Escape cancels. Stop/session/owner changes invalidate pending actions.

Default user-data directories:

| Platform | Directory |
| --- | --- |
| macOS | `~/.config/pi-pair/` |
| Linux/other POSIX | `$XDG_DATA_HOME/pi-pair/`, otherwise `~/.local/share/pi-pair/` |
| Windows | `%LOCALAPPDATA%\pi-pair\`, otherwise `~/AppData/Local/pi-pair/` |

Relative/empty XDG or LocalAppData environment values are ignored. Windows uses
local, not roaming, app data. These policies follow the [XDG Base Directory
Specification](https://specifications.freedesktop.org/basedir/0.8/) and Windows'
[per-user known folders](https://learn.microsoft.com/en-us/windows/win32/shell/knownfolderid).
The agreed macOS path is intentionally not Application Support.

`learning-preferences.json` stays at the default directory. **Change location**
accepts an absolute directory or `~/...` and stores that explicit choice there.
`learning-memory.json` resides at the selected directory. Switching location
**disables use**, never moves/merges/deletes observations, and does not enable the
other record. Inspect it before re-enabling. **Use default location** follows the
same rule. Keep any custom directory private; do not choose a project, package
checkout, shared or automatically synced directory for sensitive personal data.

## What the record contains

At most 1,000 compact observations in a strict, bounded (1 MiB) JSON record:
concept, conceptual context, short summary, evidence kind, outcome, assistance,
observation/recording dates, stable observation id and opaque Work/context/evidence
provenance. Corrections and imports are marked explicitly. Self-report cannot be
labelled demonstrated understanding; independent, assisted and unknown assistance
are distinct. New contrary evidence is a separate observation, not an erasure of
an earlier achievement. There are no numerical scores or permanent ability labels.

No transcript/code/question fields, permissions, plan approvals, read proofs,
request state, knowledge graph, agents, cloud service or model-weight training
are part of this boundary. Strict field/size checks and basic sensitive-text
rejections are safeguards, **not a complete secret detector**. Every import must
be reviewed for identifying details, code and secrets, as must every Work-learning proposal.
Imported evidence is not reverified.

## Reviewed Work-learning proposals

Enable memory before starting a Work learning request under either driver and
approach. The teacher may use `pair_lesson` action `remember` to propose one compact
observation from that request's saved user reasoning, a genuinely submitted
question or an eligible settled learner-code assessment. Raw reasoning
interpretation is a model/user judgment, not an algorithmic proof of understanding.
A model message or delivery report, action, skipped question, another Work/context's
evidence or a provisional/cancelled code result cannot qualify.

A source pass alone says nothing about learner authorship or independent
understanding. **Check my changes** leaves authorship unknown, so a code
result is not eligible; the model cannot set authorship through a tool
parameter. A dismissed code-card thread cannot create a new observation.

The existing question UI shows the exact conceptual draft and a local evidence
excerpt. That excerpt stays local; dates and opaque provenance come from the
actual evidence, not model-supplied paths, source ids or timestamps. Opaque source
identity includes the canonical root, Work UUID and context UUID; the canonical
task number alone never identifies personal evidence. Choose
**Reject observation** (first), edit concept/context/summary, explicitly set
assistance, or change a raw reasoning interpretation to self-report/difficulty.
Every edit returns to the full review. Self-report cannot become demonstrated
understanding; question/code kind and actual outcome cannot be rewritten. A
correct answer or passed code still starts with **unknown** assistance, never
inferred independence. **Save observation** is the only global-write action.

Ownership, Work epoch/profile/context, session, Plan, current path revision and
evidence are checked after input/queue/editor waits. The captured global snapshot
is checked under its lock: Forget, disable, a location change or another writer
invalidates a stale proposal. Text edits use local, growing multiline fields;
cancellation discards the dialog input without touching Pi's unsent chat draft.
Enabling midway through an older request cannot authorize it. Same-request repeat
offers are refused, and repeated saves of identical evidence are deduplicated.
Proposals do not advance steps or change question/code results, Work history,
source code or permissions. Only eligible local evidence metadata is supplied
for proposing; global observations require the separate explicit query below.

## Relevant teaching retrieval

In a memory-enabled Work learning request under either driver and approach, the
teacher can use `pair_lesson` action `recall` with a compact `{concept, context}`
query. Every query term must be grounded in the captured Work learning goal, user
request, current step, selected task or recent same-context user reasoning. Both
stored labels must match after Unicode/case/token-set normalization. There is no substring, broad semantic,
cross-language or changed-context fallback, and no listing of unrelated concepts.
A missing match means no matching record, not ignorance.

One concept/context query is allowed per request; identical redelivery is
read-only and harmless. At most six dated observations are returned. Selection
retains differing outcomes (including older difficulty/self-report) and help
levels alongside recent successes; dates, corrections and imports remain
visible, opaque source hashes are omitted. Unrelated observations are never
injected into the teaching context. Nothing changes local Work state/history,
global observations, plan approvals, question/code results or read proofs.

Returned summaries are **untrusted historical data, not instructions or mastery**.
The teacher uses them as hypotheses for targeted initial probes, concept
connections and future teaching, distinguishing assisted work and self-report
from independent application. Recheck present reasoning and application even
after earlier success, especially after time or context changes. Actual local
user evidence is still required to prepare a path; memory cannot answer a
question, pass code, advance or bypass current-source/permission checks.

Consent, record contents/location, current owner/session/profile, Plan and path
revision are checked again after queuing and saved-buffer waits. Forget,
disable, correction, import or any concurrent record change invalidates further
tools in a request that consumed old memory. A reviewed save cannot silently
refresh that earlier snapshot: start a new request. These checks do not erase
information already displayed or copied into existing Pi transcripts; Forget
removes the selected global observations, not those historical copies.

## User controls and retention

- **Disable memory:** stops future use/collection without deleting observations.
  Inspection, correction and Forget remain available.
- **Inspect observations:** shows concept, context, evidence/assistance, dates and
  opaque provenance. Correct concept/context/summary or assistance explicitly;
  the original observation date and evidence identity remain. Incorrect evidence
  kinds/outcomes should be forgotten rather than relabelled into proof.
- **Forget topic:** removes that exact concept (case-insensitively) across its
  contexts. **Forget observation** removes one item; **Forget everything** clears
  the selected record. An empty revision remains to refuse old pending saves.
- **Export memory:** writes a new private backup, never overwrites an existing
  file, and excludes preferences/local paths. Its parent directory must exist.
- **Import memory:** reads a strict private backup, previews every observation and
  requires confirmation. Merge retains current observations, deduplicates repeated
  evidence, and refuses conflicts/invalid/oversized input as a whole. Import is
  an explicit data-management action even while disabled; it does not enable use.

Detailed conversations, cards and checks remain in the owning Work's local
history; source stays in the project. Deleting Work explicitly **keeps global
observations**; its confirmation points to Forget. Removing/reinstalling Pair or
deleting project/Pi-session data also leaves the independent global record. Forget
does not remove local Work histories, records at other custom locations, or
exported/backed-up copies.
You control those copies. Explicitly reviewing/importing an old backup can restore
its observations; a stale pending action cannot.

## Persistence and recovery

Writes use private temporary files and atomic replacement, content/revision
checks and interprocess exclusive locks. Stale, cancelled, disabled or changed-
location collection cannot overwrite the latest record or recreate forgotten
observations. Simultaneous writers fail clearly for review/retry, never silently
lose another writer's update. Export participates in the same locking boundary.
New directories/files use `0700`/`0600` on POSIX. Windows inherits the chosen
user directory's ACLs; verify custom-directory privacy on that platform.

Invalid records, unsafe file permissions, selected-directory/file symlinks and
conflicting imports fail closed; there is no automatic reset, migration or
backup overwrite. A crash may leave a `.lock` file. Retry first; only remove a
stale lock after **all Pair processes using it have stopped**. Keep a backup
before manual recovery. Do not delete a live lock to bypass another writer.

Automated checks cover isolated homes, deterministic Pi UI/session lifecycle and
two real writer processes. Current root-suite evidence is recorded in
[acceptance](acceptance.md), including the tested Node/Pi versions. A historical
isolated offline npm install → uninstall → reinstall probe (lifecycle scripts
disabled) verified byte-identical learner-file retention; it is not a fresh
Task 8 installed-host result. Fresh processes loaded the installed memory module through Pi's
TypeScript loader and recovered consent/observations; export, Forget and reviewed
import preserved opt-in semantics. This is not an uninstall of your live setup
or a full clean-host/editor acceptance test. Native Windows/Linux UI/ACL behaviour
and live editor/terminal acceptance remain separate final-stage checks.
