# Permissions and file safety

Pair asks before tools or edits according to your settings and rules. It is a
permission gate, **not a sandbox**: approved commands and third-party extensions
can have side effects beyond the native file tools.

Pair's gate runs while Pair is started. Hiding the UI does not disable it;
`/pair:stop` does. Other permission extensions can still prompt independently.

## Everyday controls

Open **Settings → Permissions**. The main choices are independent:

| Choice | Meaning |
| --- | --- |
| **Ask before edits** | Always ask, follow rules, or never ask for native edits/writes. |
| **Ask before other tools** | Follow rules, or never ask for other tools. |
| **Show diffs** | Review a proposed edit before approving when it asks. |

Defaults are **Always / Use my rules / Before allowing**. Explicit deny rules
still apply even with asks turned off. An allow rule does not waive unsaved-buffer
or changed-file checks, change who drives, or authorize implementation during learning.

Review the tool, path or command in a prompt before choosing:

- **Yes once** allows that request only.
- **Yes for this task** is temporary; without a task it is **Yes until Pi closes**.
  Temporary grants do not survive a Pi session switch or restart.
- **Always…**, when offered, opens a rule editor. Review the pattern and scope before saving.
- **No** refuses it. **No, and say why** lets you submit a reason; **Escape** in
  that editor returns to the choices without refusing. A refusal is not approval
  to try another route.

File-diff decisions apply only to that edit; approving one does not approve future
diffs. Dialogs grow with their content up to 55% of the Pair window, then scroll.
The file and proposed diff appear on the left, with the explanation at bottom-left
and a compact button stack at bottom-right. Narrow windows stack the sections.
**Up / Down**
and **Enter**, or the mouse, choose an action; there are no letter shortcuts.
**Page Up / Page Down** or the mouse wheel scroll details. **Tab / Ctrl+O** expands
them. **Escape** from the main choices refuses the request. A timeout or unanswered
prompt never approves a tool.

## Configuration files

**Settings → Permissions → Show files** shows the actual paths and config issues.

| Scope | Default location |
| --- | --- |
| Everywhere | `~/.pi/agent/extensions/pi-pair/config.json` |
| This project, trusted only | `<project>/.pi/extensions/pi-pair/config.json` |
| Until Pi closes | Memory only; no config file. |

`PI_CODING_AGENT_DIR` replaces `~/.pi/agent`. Global rules load first, then trusted
project rules, then temporary grants. Pair does not load an untrusted project's
config. Policy changes normally apply to the next tool check without a restart.

The first Pair start creates the global file only if it is missing:

```json
{
  "permission": {
    "*": "ask"
  }
}
```

Missing rules ask by default. Files allow JSON comments but not trailing commas.
Malformed or unsupported settings invalidate that layer; Pair reports the problem
and falls back to conservative prompting rather than replacing your file.

## Add narrow rules

For example, allow routine reads while keeping commands and edits interactive:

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
      "*.env*": "deny",
      "~/.ssh/*": "deny"
    },
    "external_directory_read": "ask",
    "external_directory_write": "ask",
    "bash": {
      "git status*": "allow",
      "git diff*": "allow",
      "git push*": "ask"
    }
  }
}
```

- Actions are `allow`, `ask` and `deny`. A deny can include a reason:
  `{ "action": "deny", "reason": "Contains secrets" }`.
- Within one pattern map, **last matching pattern wins**. A named tool/surface
  rule takes precedence over the universal `"*"` fallback.
- `*` matches any characters, including `/`; `?` matches one character. Patterns
  match the whole value. Path rules expand `~` and `$HOME`.
- Tool rules and path rules are separate gates. A `read` allow cannot override a
  matching path deny. Native edits read and write; outside-project paths have
  an additional external-directory gate.
- Keep command rules narrow. Planning and research can use shell commands too;
  allowing a command is not proof that it is read-only. Shell moves/deletions do
  not have native edit/write's unsaved-buffer or change-tracking safeguards.

Pair has its own config. Do not copy unsupported authorizer-chain or subagent
forwarding settings from another permission extension. Avoid two permission
owners unless you want two sets of prompts.

## When an edit or check is blocked

Save the file, resolve any external changes, and retry the intended request.
A diff preview is a visual aid, not approval; Pair still owns the decision.
An approval cannot be reused if the file or request changes while you review it.

If a connected editor cannot confirm unsaved-buffer state, reconnect or update
its companion instead of disabling save guards. If a preview stalls, stop the
request and inspect the connection before retrying; repeated Enter presses can
answer a later prompt you did not intend to approve.

For learning checks without an editor, see [Complete a Try](work-learning.md#complete-a-try).
That explicit saved-files-only option does not bypass a broken expected editor.

## Logs and privacy

Under the global Pair config directory, `logs/pi-pair-review.jsonl` records
permission decisions. Set `"permissionReviewLog": false` to disable it.
`logs/pi-pair-debug.jsonl` is opt-in with `"debugLog": true`.

Logs omit raw tool inputs and patches, but error messages and matched rules can
still be sensitive. They are append-only without automatic rotation; review
and redact them before sharing.

[Plans and Work](work-ui.md) · [Saved data](workspace-storage.md)
