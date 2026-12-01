# Permission configuration

Pair adapts the rule/config conventions of
[pi-permission-system](https://github.com/gotgenes/pi-packages/tree/main/packages/pi-permission-system)
(the policy port is based on 41.0.0). Pair owns its own config and dialogs.
It does **not** implement third-party authorizer APIs or subagent permission forwarding.

Pair's gate is off before `/pair:start` and after `/pair:stop`. Hiding Pair does
not stop it. Other permission extensions may independently ask or deny.

Pair's own registered workflow tools (`pair_ask`, `pair_card`, `pair_report`,
`pair_read_task`, `pair_plan_write`, `pair_add_tasks`, `pair_lesson`) are automatically allowed by
Pair's permission policy, including under ask/deny rules. They still require the
correct live Pair request and enforce task scope, plan revisions, saved-buffer
checks and user task approval. Permission policy itself does not approve tasks
or allow unrelated `pair_*` extensions.

`pair_add_tasks` is the narrow exception for draft additions to an unused or
used Plan. It requires a captured explicit append operation, entered from the
Plan's **Add task** action or an explicit linked Work-conversation addition
request under either driver. Ordinary implementation, guidance, Chat, feedback
or Plan drafting cannot acquire it just by calling the tool. The request saves
unaccepted drafts; the user answers and refines them, then separately **Accepts**
each ready task. One Cancel-first confirmation discloses every linked Work that
will see the drafts, including finished Work; a closed Plan also requires consent
even with no links. Reopening only the Plan never reopens Work. The common
[append coordinator](shared-append.md) freezes the draft batch and
exact linked UUIDs, rechecks after waits and before publication, preserves all
existing tasks/goal and every Work, and ends the single-use grant on success or
refusal. No captured implementation scope is refreshed. General
`pair_plan_write` remains unavailable in Work or append operations.

`pair_lesson` additionally requires the captured active Work-learning operation
under either driver, its eligible Work/context, unchanged relevant Plan revision,
and current saved path revision/step. Explain offers optional practice; checked
learning uses explicit assessment. Neither approach grants implementation rights. It saves a path, current teaching, one prepared question or a link
to real code guidance with semantic history; it cannot submit an answer for you,
advance or edit source. Only Check my changes, or a reply on the code card that
carries a capture of the saved code, can save a provisional assessment of that
exact source snapshot; the assessment ends the request. Settlement publishes a
pass only if request, source, guidance and editor ownership remain valid. Separate
Finishing the step after a pass rechecks everything after the request settles,
including unsaved buffers and the plan, before advancing once; no persisted
assessment restores tool authority.
Original card code/baselines remain immutable; assessed source is later evidence.
Only explicit UI Submit records the single question result and finishes that
step. Submit rechecks the subject, task, mode, generation, plan/path revision and
idle ownership captured when the choice was made.
Question keys/feedback are not displayed before submission; saved question and
assessment evidence are scoped to their step in the same Pair history. Queued
model saves also recheck ownership and cancellation guards. `pair_ask`'s optional `purpose: probe` is
limited to active Work learning and rejects recommendations; ordinary decision
questions retain their existing behaviour. A skipped initial probe needs new
user reasoning before a path can be planned.

Learning-memory `recall` reuses that exact Work-learning authority; it is a bounded,
read-only concept/context query, not a new tool exemption or global-data writer.
The captured consent/record, session, task, mode, plan and lesson position are
revalidated after queuing and saved-buffer waits. Returned historical claims
cannot satisfy local reasoning, source-read or check/advancement gates. Forget,
disable, correction or location/data changes invalidate subsequent tools in a
request that consumed old memory, including an already-open question's answer.
Saving a reviewed observation does not silently refresh its recalled snapshot.
See [Learning memory](learning-memory.md) for relevance and privacy limits.

## Config files and defaults

| Scope | Location |
| --- | --- |
| Everywhere | `~/.pi/agent/extensions/pi-pair/config.json` |
| This project (trusted only) | `<cwd>/.pi/extensions/pi-pair/config.json` |
| Until Pi closes | In memory; edited through Settings or prompt grants, not a file |

`PI_CODING_AGENT_DIR` replaces `~/.pi/agent`. **Settings → Permissions → Show files** shows the
actual paths. Additional policy settings are available in these files.

The first explicit Pair start creates the global file **only if missing**:

```json
{
  "permission": {
    "*": "ask"
  }
}
```

Missing files, tools and unmatched patterns ask by default; there are no hidden
read/shell allow rules. Native file diffs are reviewed by default even when a
policy rule would otherwise allow the edit. Without an interactive UI, an ask
blocks rather than silently approving.

When **Show diffs → Before approving** applies, the permission prompt previews
only in the editor. **Review the proposed diff in your editor** appears only
after the editor confirms that preview. Otherwise the prompt says **Connect an
editor to preview diffs**; it never embeds the patch in Pi. The **Allow?** prompt
still owns the permission decision, and nothing is saved before approval.

Files accept JSON with `//` and `/* ... */` comments, but not trailing commas.
Every field is optional. Unknown top-level settings, malformed actions and
unsupported API settings invalidate that whole layer. Show files and prompt details
show issues; invalid layers fall back to Always asking before edits, rules for
other tools and diff review.
Invalid files are never silently replaced. Fix them before saving through Settings.

Policy is refreshed before tool checks; restart is not normally needed for
config edits. Installing updated Pair code still requires Pi's `/reload`.

### Scope and merging

Precedence is global → trusted project → session/task grants. An untrusted
project's file is neither loaded nor writable through Pair. Scalar settings and
arrays replace inherited values. Rule pattern maps merge in order: overriding a
pattern moves it to the end. `shellTools` merges by tool name; `commandEffects`
merges by command name, replacing a colliding command entry as a whole.

“Yes for this task” expires outside that task scope; without a task it is a
temporary grant labelled **Yes until Pi closes**. These grants are ephemeral,
cleared on a native conversation switch or close, not restored with saved history.
“Always” saves the visible pattern in the selected global or project file. If a
call has several independent asks, Always saves its first asking surface; it is
not an implicit grant to every gate.

## Rules

Each key in `permission` is a tool or policy surface. A string is a catch-all
for that surface; an object is an ordered pattern map. Actions are `allow`,
`ask`, `deny`, or `{ "action": "deny", "reason": "..." }` (reason ≤500 characters).

```json
{
  "permission": {
    "*": "ask",
    "read": "allow",
    "grep": "allow",
    "find": "allow",
    "ls": "allow",
    "path_read": {
      "*": "allow",
      "*.env*": { "action": "deny", "reason": "Contains secrets" },
      "~/.ssh/*": "deny"
    },
    "external_directory_read": "ask",
    "external_directory_write": "deny",
    "bash": {
      "git status*": "allow",
      "npm test*": "allow",
      "git push*": "ask",
      "rm *": "deny"
    },
    "compress": "allow",
    "decompress": "allow",
    "search_context": "allow",
    "acp_status": "allow"
  }
}
```

**Last matching pattern wins within a surface.** A surface-specific rule beats
the universal `"*"` fallback regardless of key order. `*` matches any characters,
including `/`; `**` behaves the same. `?` matches one character. Matching covers
the entire value, not a substring. Path patterns expand `~`/`$HOME`; relative,
absolute and canonical/symlink spellings are checked conservatively. Windows
path matching ignores case and accepts either separator.

### What patterns match

| Surface | Value checked |
| --- | --- |
| `read`, `edit`, `write`, `grep`, `find`, `ls` | File/directory path |
| `bash` | Parsed shell commands, including chains and substitutions |
| `path_read`, `path_write` | Cross-cutting paths exposed by path-aware tools or shell analysis |
| `external_directory_read`, `external_directory_write` | Paths outside the working directory |
| `path`, `external_directory` | Sugar for both directional gates |
| `mcp` | Derived MCP server/tool/discovery targets |
| `skill` | Skill name |
| Other registered tool name | That tool; a path-bearing input also gets path gates |

Bare family rules expand first; explicit `_read`/`_write` rules take precedence
regardless of their key order. Unknown access direction checks both directions.
A native edit reads **and** writes, so a `path_write` allow alone is insufficient.
All independent gates are evaluated: a per-tool allow cannot hide a path/external
deny. Cross-cutting `path` rules apply where explicitly configured; the external
boundary gate also applies to otherwise unconfigured outside paths.

For example:

```json
{
  "permission": {
    "mcp": { "*": "ask", "docs:search": "allow", "docs_search": "allow" },
    "skill": { "*": "ask", "librarian": "allow" },
    "my_extension_tool": "ask"
  }
}
```

MCP proxy inputs and Pi tools named `mcp__<server>__<tool>` share MCP policy.
Targets include the server, `server:tool`, `server_tool`, full Pi tool name and
`mcp_call`; put narrower denies last. Explicit MCP allows also enable baseline
discovery targets. Pair reads MCP server names from global/trusted-project
`mcp.json`. There is no per-agent frontmatter/authorizer registration layer.

ACP tools need only ordinary rules. Tool/package provenance is not an allowlist,
and tools registered later are included. Task requests must omit
`decompress.toFile`; restoring into context is supported, arbitrary ACP file
export is not native guarded editing. An approved extension (including one that
launches other agents) runs its own implementation: Pair is a decision gate,
**not a sandbox**, and cannot supply native file guarantees inside that code.

Active Work, teaching and assessment requests also enforce operation/effect
classification. A generic extension allow rule cannot grant an unclassified
side effect, source editing during teaching, or model implementation while You
drives. Recognized context-only tools still follow their configured policy.
Active native Chat source effects share the workspace effect coordinator without
acquiring Work authority; stopped Pair leaves ordinary Pi behavior alone.

### Web research during planning and Work

When the optional [pi-web-access](https://github.com/nicobailon/pi-web-access) plugin is installed,
its activation, search, source-check, fetch and stored-result tools are available for Plan and Work research.
Pair recognizes the registered plugin and its configured tool names; unrelated extensions remain restricted.
These tools follow ordinary tool permission rules: an allow proceeds, an ask prompts, and a deny blocks.
With tool prompts disabled, asks do not prompt; explicit denies still apply. Append-only operations and
saved-code assessments do not gain web access. Like other extensions, the plugin is not sandboxed by Pair:
searches and fetches can access external services, use local caches and incur provider charges. Its fetch tool
can also process local video and clone repositories; these use the tool's permission rule, not Pair's file-path gates.

### Commands during planning and research

The built-in `bash` tool is available for Plan outlining/discussion and Work
research or guidance, not just implementation. For example, the model can run
`gh issue view 2099 --repo IntersectMBO/cardano-db-sync --comments` rather than
asking you to paste the issue and comments. Missing tools, authentication or a
permission refusal are reported normally; Pair does not install or authenticate
`gh` for you.

Commands follow the existing command/path rules and permission prompts. There
is no automatic `gh` approval or separate read-only command allowlist. An allowed
command can have side effects, including file writes, even where native
`edit`/`write` tools are unavailable: this gate is **not a shell sandbox**. Keep
persistent command rules narrow. For authorized source changes, the model is instructed
to use native `edit`/`write` for file contents, not shell commands or scripts. It may
use shell commands to move or delete files when the task requires it, subject to the
same permission rules. Those operations do not receive native edit/write's unsaved-buffer
or changed-file tracking safeguards; affected paths should be reported separately.

Execution retains the captured request, cancellation and project effect slot.
A Plan command creates no Work or implementation approval. Saved-task approval,
saved-snapshot lesson checks and append-only requests retain their narrower
scope and do not gain shell execution.

### Shell aliases and command effects

If an extension exposes shell execution under another name, declare its input
fields so it uses bash parsing/rules rather than just a generic tool rule:

```json
{
  "shellTools": {
    "exec_command": { "commandArgument": "cmd", "workdirArgument": "workdir" }
  },
  "commandEffects": {
    "git": {
      "unlessOption": ["--output"],
      "subcommands": { "log": "read", "diff": "read" }
    },
    "custom-reader": { "effects": "read", "unlessOption": ["--in-place"] }
  }
}
```

`workdirArgument` is optional. Shell aliases use the `bash` surface, command
splitting, wrapper floors, path and external gates. An invalid command/workdir
blocks. Opaque or partially parsed commands remain conservative.

`commandEffects` declares path-operand effects: `"read"`, `"write"`, an array
of those, or `[]` (no filesystem operands). Keys are bare basenames, not paths.
Subcommands match exact following words. An `unlessOption` withdraws the
declaration. These declarations are trusted assertions, not verified behavior;
keep them narrow. They cannot override the built-in reader core or remove an
indirection-wrapper floor. Unknown directions consult both path directions.

## Runtime and dialog settings

| Setting | Default | Effect |
| --- | --- | --- |
| `askPlacement` | `"overlay"` | `"overlay"` or `"prompt"`; prompt placement is also used while Pair is hidden |
| `askEdits` | `"always"` | Ask before edits: `"always"`, `"rules"` or `"never"` |
| `askTools` | `"rules"` | Ask before other tools: `"rules"` or `"never"` |
| `showDiffs` | `true` | Include exact diff review when an edit/write actually asks; unavailable in Settings while edits never ask |
| `doublePressToConfirm` | `false` | One hotkey press decides. Set `true` to require two matching presses; Enter and mouse remain single-select |
| `permissionDialogKeys` | See below | Remap TUI decision hotkeys |
| `promptNotifications` | `[]` | TUI channels: `"bell"`, `"osc9"`, `"osc777"` |
| `promptTimeoutMs` | Omitted: no timer | Positive milliseconds from showing a prompt; expiry blocks as unanswered |
| `promptMaxRows` | `24` | Compact TUI viewport budget, also bounded by terminal height |
| `promptFieldMaxWidth` | `400` | Compact TUI field character budget; full values remain in expanded details |
| `permissionReviewLog` | `true` | Write request/answer/outcome and preview-stage audit events |
| `debugLog` | `false` | Write policy surface/state/origin/pattern diagnostic events |
| `reviewLogFieldMaxWidth` | `1000` | Maximum string length in review/debug events |
| `piInfrastructureReadPaths` | `[]` | Narrow explicit roots/globs relieving only the default external-read ask |

**Explicit denies always apply**, independently of all three preferences. Native
edit/write and other-tool asks are decided separately after every policy surface
has been checked. Show diffs controls review only when an edit actually asks;
it does not create an ask or override a deny. The preferences never bypass
native request/driver, saved-buffer, target, input, saved-byte or final execution
checks. Policy is rechecked after a prompt or editor wait.

The default is Always / Use my rules / Before approving. Use my rules for both
surfaces with Not needed follows policy without mandatory diff review. Always /
Never / Before approving reviews edits while allowing non-denied other tools.
Never / Never suppresses asks but not explicit denies. Other combinations are
supported independently, including rule-based edits with other tools on Never.

### Dialog keys and layout

```json
{
  "doublePressToConfirm": false,
  "permissionDialogKeys": {
    "approve": "y",
    "approveSession": "s",
    "approveSessionBoth": "b",
    "deny": "n",
    "denyWithReason": "r"
  },
  "promptNotifications": ["bell"],
  "promptMaxRows": 24,
  "promptFieldMaxWidth": 400
}
```

`y`: Yes once; `s`: **Yes for this task**, or **Yes until Pi closes** without a task;
`b`: the same scope plus both
read/write directions for asking path/external gates; `n`: No; `r`: No and why.
The `b` choice exists only for directional gates. File diffs offer only Yes,
No, and No with reason: scope/Always/both grants never approve future diffs.

Use a single printable ASCII key. Duplicate keys, control/sequence bindings and
another action's reserved default key fall back to the default with a visible
warning. Other input cancels a pending hotkey confirmation. Pattern editing
uses the shared bordered multiline field: arrows edit text, Shift+Enter inserts
a line, and Tab switches the save destination. Long fields scroll with the caret.
No-and-why and Settings rule inputs use local dialogs without clearing Pi's chat
draft or sending their text as chat. Every new prompt and Always-save form has a 500ms
accidental-input guard, independent of double-press confirmation. Buttons render
immediately; the guard delays input acceptance, not their appearance.

Arrows + Enter and mouse select the visible choices. Tab or Ctrl+O expands
full values, input and rule details; scrollbars, wheel or PgUp/PgDn scroll
evidence without moving the decision. Very small viewports cannot
approve an invisible request. RPC/frontends retain their selector UI: key,
layout and terminal notification settings are TUI-only.

A prompt timeout starts **after queueing and editor-preview preparation**, not
while waiting behind another decision. Any TUI key, click or wheel interaction
stops it, including input during the accidental-input guard. RPC selectors
cannot report input activity, so their deadline remains active. Timeouts never
approve and are reported as “nobody answered”, not a deliberate user denial.
Notifications name **Pi permission** and the tool, never a native conversation ID,
command, path or input.
Their delivery depends on terminal/multiplexer support.

### Infrastructure reads and logs

`piInfrastructureReadPaths` accepts directory/file prefixes or globs with
`~`/`$HOME`, `*`, and `?`. It applies only to `read`, `grep`, `find`, `ls`, and
only relieves an otherwise-default external-read ask. Tool/path rules, explicit
external rules, denies, invalid-config handling and canonical/symlink checks
still apply. Pair does not auto-discover global install/harness roots. Keep
entries narrow; do not cover secrets or logs.

Logs are under the global Pair config directory:

- `logs/pi-pair-review.jsonl`
- `logs/pi-pair-debug.jsonl` (opt-in)

Events correlate tool-call/session IDs, answers, policy outcomes and failed
preview stages. Raw tool inputs and patches are omitted. Matched rule patterns
and error messages can still be sensitive: truncation is not redaction. Files
are append-only, have no automatic rotation, and string limits are not a total
size cap. Disable review logging with `"permissionReviewLog": false`.
Logging failures warn once and do not grant or deny an operation.

Diff reviews also log `preview:start` / `preview:end`, one `prompt:rendered`,
and `preview:closing` / `preview:closed`. Duration fields (`elapsedMs`) measure
preview requests, the first fully built Pi prompt, and cleanup; they do not
measure how long you take to decide. A cleanup error retains its duration.
First paint means Pi built the frame, not that the terminal displayed it.
These timings add no tool input, code, or terminal contents, and require no
polling. Pair pauses its background animation and reuses the underlay while
Pi owns a native dialog; the native dialog/loader still controls its redraws.

## Editor-preview failures

An intermittent Emacs/Ghostel edit-review freeze remains under investigation;
its cause is not confirmed. If a prompt stalls, avoid repeatedly pressing Enter
or disabling save guards. Record sanitized review timings and which pane had
focus. The [acceptance record](acceptance.md) keeps this separate from passing
automated checks; local investigation notes are not part of the npm artifact.

The editor's diff is a visual copy, not an approval authority. When it opens,
permission and review dialogs show the file summary and choices without duplicating
the code or displaying redundant navigation-key footers. If the editor preview fails
or times out, Pi warns and still shows the proposed diff in the terminal.
Closing an old preview is best-effort and cannot discard your answer. A bridge
failure during a mandatory saved-buffer check still blocks the write; Pair
never silently treats a failed expected editor as an absent editor. Newer disk
saves, changed inputs and changed targets still win over an earlier approval.

## Migrating upstream config

Pair and pi-permission-system read **different files**. Pair can explicitly
import `permission`, `shellTools`, `commandEffects`, and
`piInfrastructureReadPaths` from the other extension's matching scope; it never
imports ask preferences, authorizers, notifications or forwarding settings automatically.
Avoid running two permission owners if you do not want two sets of prompts.

Do not copy `forwardingTimeoutMs` or a nonempty `authorizerChain` into Pair:
they invalidate that config layer because those APIs are not implemented.
An empty `authorizerChain` is accepted for compatibility but has no effect.
Legacy `toolInputPreviewMaxLength` and `toolTextSummaryMaxLength` are accepted
but ignored; replace them with `promptMaxRows` and `promptFieldMaxWidth`.
