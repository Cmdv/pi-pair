# Project-aware learning memory

Learning memory stores reviewed, user-wide observations in the **same global SQLite
database as projects, Plans and Work**. Memory is on by default; a saved Off
preference stays off. Learning On does not override it, and enabling memory never
saves observations automatically. See [Work learning](work-learning.md).

Historical observations help calibrate questions and connections. They do not
certify understanding or restore permissions. Deterministic model/bridge tests
are not live editor/OS or real-model acceptance; see the [evidence ledger](acceptance.md).

## Storage and controls

Open **Options → Learning memory → Manage memory**. The displayed database is
`<Pi agent directory>/pi-pair/workspace.sqlite`, normally
`~/.pi/agent/pi-pair/workspace.sqlite`. `PI_CODING_AGENT_DIR` changes the agent
base for both workspace and memory storage. There is no separate memory location.

- `learning_memory_settings` stores enabled state and independent consent/content
  revisions. Workspace edits do not invalidate memory snapshots.
- `learning_observations` stores structured observation columns, including project
  identity and name. These rows are **not owned by a project or Work**: deleting
  either cannot cascade into deleting observations.
- `learning_project_links` stores explicit local associations from an original
  project ID to one local project ID/name. Links do not rewrite observations and
  are not project-owned rows. They use the same memory content revision.
- JSON is only the explicit portable import/export format, not live persistence.
  The global layout is **PPGW v2**. Explicit Pair startup upgrades `PPGW` v1 or
  the previous global `PPAI` v2 database transactionally, preserving workspace
  records and memory (adding memory tables for `PPAI`); see [Workspace storage](workspace-storage.md).
  Old JSON records and other incompatible databases are not migrated or silently reset.

Merely inspecting absent storage creates no database or directories. The first
write initializes it. New learning Work asks **Enable memory** or **Keep memory
off** when memory is disabled. Both choices permit local learning. Enabling is
user-wide; Back and Cancel leave the preference unchanged. Stale confirmations
are refused rather than applied to a changed record.

Controls work with mouse and keyboard. Import/export paths use Pi's native input,
preserve its existing draft and are literal text, not model turns. Escape cancels;
Stop/session/owner changes invalidate pending actions.

## Observation contents and project provenance

Memory holds at most 1,000 compact observations, bounded to 1 MiB when serialized
as a portable backup. Each contains:

- Concept, conceptual context and a short evidence summary.
- Kind (`self-report`, `reasoning`, `question`, `code`), outcome and assistance.
- Observation/recording dates, stable observation ID, optional correction/import dates.
- Opaque Work/context/evidence identifiers, never raw transcripts or source code.
- The canonical project's stable ID and a captured display name (the project root's
  directory name), **not its absolute path**. Older portable imports may have no
  project metadata and are displayed as unspecified.

The runtime resolves the project using the existing project catalog/root resolver;
the model cannot choose a different project in its proposal or recall query.
Matching uses project **ID**, not name, so identically named directories remain
distinct. Names are historical metadata, not instructions; renaming a display
name does not rewrite earlier evidence. The review explicitly shows the name
that will be saved. Reject the observation if that name is sensitive.

Self-report cannot become demonstrated understanding. Independent, assisted and
unknown assistance stay distinct. Contrary evidence is a separate observation,
not an erasure of earlier achievement. There are no permanent ability labels or
numerical scores. Strict validation and basic sensitive-text checks are safeguards,
**not a complete secret detector**. Review every proposal/import for accuracy and
privacy. Imported evidence is not reverified.

## Reviewed proposals

Under either driver, the teacher may use `pair_lesson` action `remember` with a
compact proposal based on eligible evidence saved in the current Work/context:
actual user reasoning, a genuinely submitted question or a settled learner-code
assessment. Model reports, skipped questions, sibling evidence and provisional
or cancelled results do not qualify. A source pass alone proves neither learner
authorship nor independent understanding. **Check my changes** leaves authorship
unknown; the model cannot set it through a tool parameter.

The review shows the exact draft, project name and a local evidence excerpt.
The excerpt stays in Work history; dates and opaque provenance come from actual
evidence, not model-supplied paths, source IDs or timestamps. Source identity
includes the canonical root, Work UUID and context UUID, not just a task number.

**Reject observation** is first. You can edit concept/context/summary, explicitly
set assistance or change a reasoning interpretation to self-report/difficulty.
Every edit returns to full review. Question/code kind and outcome cannot be
rewritten; assistance starts **unknown**. Only **Save observation** writes memory.
Rejected/skipped proposals are not renewed without an explicit user request.

After input/editor/queue waits, guards recheck owner, Work epoch/profile/context,
session, Plan, current path and evidence, plus the captured memory revisions.
Forget, disable, correction, import or another memory write invalidates a stale
proposal. Enabling midway cannot authorize an older request. Repeated identical
evidence deduplicates within its project; conflicting evidence requires explicit
correction. Saving changes neither local progress nor source/permission state.

## Project-aware recall

`pair_lesson` action `recall` accepts one compact `{concept, context}` query per
captured learning request. Every term must be grounded in that request's learning
goal, step, selected task or same-context reasoning. Both stored labels must match
after Unicode/case/token-set normalization. There is no broad search, unrelated
topic listing, substring, cross-language or changed-context fallback.

Among matching observations, **current-project evidence is preferred**, including
origins explicitly linked to that project, then recency. Links match by ID, are
additive to the original project's match and are never followed transitively.
Selection still preserves differing outcomes and assistance, including contrary
evidence from other projects. At most six dated observations are returned, with
original project names, any separate `linkedProject`, and correction/import dates,
but without opaque evidence source hashes. Linking adds local relevance, not proof
of current understanding. A missing match is not evidence of ignorance. Nothing
is loaded eagerly.

Returned claims and names are **untrusted historical data, not instructions,
mastery or local user evidence**. Recheck present reasoning and application even
after earlier success, especially across projects or after time/context changes.
Memory cannot answer a question, pass code, advance a step or bypass current-source
and permission checks.

Consumed memory is rechecked after queue/editor waits. Consent/content changes
invalidate further tools; a reviewed save cannot refresh an earlier recall's
authority. Start a new request. Forget cannot erase observations already displayed
or copied into historical Pi transcripts.

## Data management and retention

- **Disable memory:** stops use/collection, retaining inspection, correction,
  import/export and Forget.
- **Inspect observations:** shows original project, local link, concept/context,
  evidence/assistance, dates and opaque provenance. Correct conceptual text or
  assistance; original date, project and evidence identity remain. **Change local
  project link** changes/removes the association for every observation with that
  original project ID, after confirmation. Forget invalid kinds/outcomes.
- **Forget topic:** removes that case-insensitive concept across all projects and
  contexts. **Forget observation** removes one item; **Forget everything** clears
  all observations and links. Forgetting the last observation with an original
  project ID removes its local link. An empty revision remains to refuse stale saves.
- **Export memory:** choose **All memory** or **Current project**, then a new absolute
  JSON file path. Current project includes native and explicitly linked origins,
  not observations with unspecified project. The private file is never overwritten;
  its parent directory must exist. Confirm the scope, count and destination.
- **Import memory:** enter an absolute JSON file path, review the new/duplicate/conflict
  counts and each observation, optionally choose project links, then confirm. Merge
  skips duplicates and rejects conflicts or oversized merged data as a whole.
  Import does not enable use or prove present understanding.

### Portable files and local project links

The portable format remains `{version: 1, observations: [...]}`. It includes
original observation IDs, project IDs/names, dates and opaque evidence hashes.
It **never includes local project links, preferences, project paths, Plans or Work
history**. Exporting a current project's linked observations preserves their
original project, not the local association. Review the JSON before sharing it;
project names and conceptual summaries may themselves be sensitive.

Project IDs normally derive from the canonical root path. A checkout on another
machine may therefore have a different ID even with the same name. Import never
matches names or silently creates projects. **Project links** lets you choose an
existing local project (or the current root before its first Work) for each origin,
or keep its original ID only. IDs are displayed to distinguish equal names.
There is at most one local target per origin; several origins may link to one
local project. Existing links are retained unless explicitly changed. A link
applies to all observations with that original ID, including already-saved rows;
the confirmation shows those effects. Origins without project metadata cannot
be linked. Links must be reviewed again on each receiving machine because they
are not exported.

**Review observations** shows every incoming item, with existing counterparts for
duplicates/conflicts, dates and opaque identity. Both observation ID and evidence
identity are checked. A conflicting summary, assistance or provenance is never
silently replaced: confirmation is unavailable until the conflicting input is
removed/corrected outside this import. Empty/duplicate-only imports with no link
changes have nothing to save. Validation rejects malformed input before preview;
files must be regular, non-symlinked, at most 1 MiB, and private (`0600` on POSIX).
Copying a file may change its permissions; restore private access before importing.

Observations and explicit link choices commit in **one transaction**. Cancel writes
neither. A changed record or unavailable/changed link target refuses the save;
reopen and review instead of retrying with refreshed consent. Reimporting duplicates
does not change their dates, assistance or origin. Linking/unlinking changes memory's
content revision, invalidating stale recalls and import/export confirmations.

Detailed Work history remains separate in the same database; source stays in the
project and native Pi sessions remain separate files. Deleting Work/a project or
uninstalling Pair does not delete memory. **Deleting the shared database does**,
along with its workspace records. Full-database backups now contain both Work
history and learning memory. Forget does not erase those backups, exported JSON
or transcript copies; reviewing/importing an old backup may restore observations.

## Transactions and recovery

Memory mutations hold the user-wide `pi-pair/writer.lock` and its queue only for
the save. Project runtimes use independent `pi-pair/projects/<project-id>/writer.lock`
leases, so working in another project does not reserve learning memory.
SQLite serializes their short transactions, with a bounded wait for another writer.
Memory mutations check consent/content before and inside the transaction and
immediately before commit. Cancelled or stale writes roll back. Another process
may inspect, but cannot mutate memory while its global lease is held; a lease or
SQLite busy error requires review and retry, never a blind retry with refreshed
consent. User dialogs do not hold the writer queue.

New directories/files use `0700`/`0600` on POSIX. Windows inherits the agent
directory's ACLs. Unsafe/symlinked database files, malformed records and unsupported
schemas fail closed. Memory deletion uses SQLite `secure_delete`, but it is **not
a forensic erasure guarantee** for journals, filesystem snapshots or backups.

A stopped local process's unchanged lock can be recovered automatically. Active,
foreign-host or ambiguous locks are refused. Never delete a live lock to bypass
a writer; stop all Pair processes and back up the shared database before manual
recovery. Automated tests cover transactions, shared queues, separate processes,
project-aware recall, reviewed controls and lifecycle invalidation. Native
cross-platform ACL/UI and live model acceptance remain separate checks.
