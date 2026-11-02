# Work setup and profile options (Task 4)

Work has one setup flow, reached through **New work**, including from Learn.
There is no separate lesson record or creation flow. See the reviewed
[contract](work-and-learning-contract.md) and [runtime](work-runtime.md).

## Draft, create, then begin

1. Give Work a short name and an optional intent. Conceptual discussion,
   practice and other non-code work are valid; no activity classification or
   Starting point questionnaire is required.
2. Choose no Plan, or an open, fully approved Plan. Linking creates a new Work
   UUID; it does not inherit another Work's profile or change the Plan.
3. Preview the profile and learning goals. Back, edits and cancellation remain
   local to the draft. **Create Work** is the only creation action.
4. Begin through a separate explicit prompt/action. Creation, task selection,
   preview and goal suggestions send no model request.

Setup preserves the native unsent prompt. Escape/Cancel publishes neither a
Work nor chosen goals and does not change future defaults. Reopening starts a
new draft. Plan revisions and request/session ownership are checked again when
creating, so a changed/reopened Plan requires a fresh choice rather than silently
upgrading the draft's link.

## One saved profile, independent choices

- **Driving:** Model drives or You drive.
- **Learning:** Off, or On with **Explain as we go** or
  **Teach, practise and check**. Neither approach changes Driving.
- Help is shown for user driving or Learning On; Model pause controls are
  hidden for user driving. Hidden preferences remain saved.
- Test controls explicitly apply only when code/tests are relevant. They do
  not require a non-code activity to create source files, guidance notes or
  code checks. TDD displays/uses an effective run policy of Each without
  overwriting the saved run preference; leaving TDD reveals that preference.

The existing persisted Profile is authoritative. Execution captures that
Work's effective settings, intent and active objective origins. The internal
pure-engine settings projection is not another saved profile.

## Editable goals, not inferred achievement

Suggestions are a bounded local transformation of explicit intent, falling
back to the chosen Plan's already-available goal. There are at most two initial
suggestions and three editable objectives. Insufficient context leaves an empty
editable preview. No model call, self-rating or extra approval is needed.

Suggestions are labelled **Suggested** and saved with that origin. Editing one
or adding your own marks it **Your objective** (`explicit`). Removing one or
returning to the preview preserves your edits. Suggested goals carry no learner
evidence, assessment or claim of prior knowledge. The captured request keeps
task-specific targets and just-in-time prerequisites within the objectives.

## Options scopes and invalidation

Options first requires an explicit choice: **This Work** or **Future Work
defaults**. Without a current Work, only future defaults are offered. Saving
future defaults affects newly created Work, not existing profiles or their live
requests. **Edit intent and goals** uses the same cancellable Work draft and
saves only the current Work.

Current-Work changes use its captured revision and invalidate obsolete owned
requests through the existing authority epoch. Turning Learning Off keeps paths,
notes, evidence and saved explanation readable. Turning it On does not revive
queued or checking actions; a new request must pass current eligibility. Driver
changes likewise cannot let an old editor/assessment response publish under the
new profile. Executing effects still require stop/drain before an affected
control can commit.

Permission scopes and optional user-wide learning memory remain separate.
Learning On, creating goals and saving a profile do not enable global memory,
change its retrieval consent or publish observations to it.

## Validation boundary

Focused deterministic Pi tests cover both drivers and all three effective
learning states, linked/standalone non-code setup, editable goals, cancellation,
explicit start, defaults isolation, retained hidden/TDD preferences and held
queue/editor/assessment invalidation. Keyboard and mouse tests use widths 38,
42, 64, 80 and 130 and short heights. These checks are not live terminal/editor
acceptance or minimum Node 22.19 validation. Broader teaching integration,
navigation, shared append and complete-journey acceptance remain later tasks.
