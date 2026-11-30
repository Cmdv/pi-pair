# New work and Settings

Work has one draft-only setup flow, reached through **New work** or a Plan's
**New work** (`Shift+W`) action. See the [contract](work-and-learning-contract.md) and
[runtime](work-runtime.md).

## Name, profile, Goal, then Start work

1. Name this Work. Without an accepted Plan, **Without a plan** is selected;
   **With a plan** stays visible but unavailable, with its reason. Linked Work
   requires an open Plan with every task accepted. Only the first Work from a
   Plan is prefilled with the Plan's name. Later names start empty, and names
   already used by another Work from that Plan are refused, including finished
   Works. The storage transaction rechecks this too.
2. Choose the profile through the same dropdowns as Settings: **Driving**,
   **Learning**, **Approach**, **Help**, **Model pauses**, **Test style** and
   **Run tests**. Approach is shown only while Learning is On; its saved choice
   returns if Learning is turned back on. Help and the test and pause settings
   remain available independently. A line above the actions explains the focused
   setting or highlighted dropdown choice without changing it. Setup starts with
   a fresh profile, not another Work's choices or saved future defaults.
3. Without a Plan, enter an optional multi-line **Goal**. Enter moves to the
   next field; Shift+Enter, Alt+Enter or Ctrl+J adds a line. Empty fields show
   a dim tip. Back keeps the text and choices. A Plan supplies linked Work's
   goal and task context, so linked setup skips this screen.
4. If Learning is On and memory is Off, choose **Enable memory** or **Keep
   memory off** in a separate step. Consent is only a draft until starting.
5. **Start work** saves the Work and starts it. Cancel before saving publishes
   neither Work nor memory changes. The main action is focused and first;
   Cancel is last. Letters in a text field type normally. Typing on a choice
   goes to Name or Goal when that step has a text field.

Starting uses the current conversation silently if it is free or already owns
this Work. Only a conflicting owner opens **Which Pi session?**; Resume appears
only when usable. Cancel there keeps the newly saved Work without switching
owners. Starting it later asks again if the conflict remains. Native unsent
text is not used as the automatic request or overwritten.

- **Learning On:** send the Goal automatically, or begin read-only learning
  clarification if there is no Goal. **Accept setup** remains explicit; this
  request does not implement source, start a task or teach a lesson automatically.
- **Learning Off, linked:** begin the first eligible Plan task immediately.
- **Learning Off, standalone with a Goal:** send that Goal exactly once.
- **Learning Off, no Goal:** focus the native prompt without a model request.

If starting fails after saving, the dialog says that the name, Goal and profile
were saved. **Reopen Work** opens that same record passively; it never makes a
second Work or retries an uncertain request automatically. Plan revisions,
current ownership, idle state and memory consent are rechecked before saving.
Opening existing Work, browsing tasks or changing Settings never auto-starts it.

## Settings for the viewed Work

Use **Settings** in the top header, `/pair:settings`, or `s` while browsing.
In **Sections**, ↑/↓ selects the editor. → or Enter moves into it; ← returns
to Sections. Esc dismisses a dropdown without choosing, or closes the main
dialog. The title names the Work being edited; Work profile and Tests say
**This Work**. Editing another Work does not adopt it or switch conversations.
Without a Work, permissions and memory remain accessible. **Edit goals** uses
a cancellable draft for that Work only.

Every available profile row is a dropdown with the same label in setup and Settings;
Approach is hidden when Learning is Off. Walkthrough offers explanation without mandatory quizzes; practice adds checks
and feedback. Neither changes Driving. Inapplicable preferences remain saved.
**Tests first (TDD)** fixes the effective run policy to **After each change**
without overwriting the saved run preference. Test choices apply only when
code or tests are relevant; conceptual work needs neither.

Profile changes invalidate obsolete owned requests through the existing
revision and authority guards. Learning Off keeps paths, cards and evidence
readable; turning it On cannot revive old queued actions or assessments.
Driver changes cannot authorize an old implementation or editor response.
Source mutations must stop and drain before an affected control can commit.

## Permissions and memory are separate

Permissions use **Ask before edits**, **Ask before other tools** and **Show
diffs**. Their scopes are **Until Pi closes**, **This project** (trusted projects
only) and **Everywhere**. Paths and configuration details are behind **Show
files**. See [permissions](permissions.md) for the gate and configuration keys.

Learning memory is **Everywhere**, separate from Work-local paths and history.
Its description precedes **Manage memory**; its database path is behind **Show
files**. Memory is on by default, but a saved Off preference stays off unless
you explicitly enable it. Every proposed observation still requires review.
