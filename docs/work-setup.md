# Work setup and profile options (Task 4)

Work has one setup flow, reached through **New work**, including from Learn.
There is no separate lesson record or creation flow. See the reviewed
[contract](work-and-learning-contract.md) and [runtime](work-runtime.md).

## Draft, create, then begin

1. Give Work a short name and choose **Without a plan**, or an open, fully
   approved Plan. The first screen has no goal editor. Linking creates a new
   Work UUID; it does not inherit another Work's profile or change the Plan.
2. Choose the profile for this Work. Every new setup asks explicitly, starting
   from Model drives / Learning Off rather than saved future defaults. Back,
   edits and cancellation remain local to the draft.
3. Only without a Plan, **Continue to goal** opens a large editor asking what
   you want to learn or work on, according to the profile. The goal is optional:
   the model can clarify it later. With a Plan, **Continue to start** skips this
   screen because the Plan supplies the context. Goal text survives Back and
   profile edits. When Learning is On and global memory is Off, choose **Enable
   memory** or **Keep memory off** before Start; consent is still only a draft.
4. At **Start**, choose **Create Work**. This saves and opens the Work without
   asking for a destination. Learning Off opens it for browsing, leaving any
   other current item in place until an actual prompt/action. Finishing setup
   places the cursor in the prompt; opening existing Work or editing its profile
   does not auto-focus it. Back/Cancel before creation changes neither Work nor memory.
5. With Learning On, completing creation starts read-only learning setup
   automatically, with or without a Plan. Starting uses the current conversation
   silently when free or already owned by this item. Only a conflicting owner
   opens the shared **Which Pi session?** dialog. It names both items, explains the
   effect, and shows Resume only when available. A later conflicting start asks
   again; browsing and Options never ask. Pair uses
   the saved goal, asks necessary questions and proposes learning choices for review.
   **Accept setup** remains explicit; no task, teaching or implementation starts
   automatically. Learning Off still waits for an explicit prompt/action.
   Opening/restoring existing Work, editing its profile, task selection, preview
   and goal suggestions send no model request. **Set up learning** remains
   available to retry unfinished setup.

Draft setup and keeping the current conversation preserve the native unsent prompt.
Escape/Cancel publishes neither a
Work nor chosen goals and does not change another Work's profile. Reopening starts a
new draft. Plan revisions and request/session ownership are checked again when
creating, so a changed/reopened Plan requires a fresh choice rather than silently
upgrading the draft's link. If Pi cancels a requested native session switch after
creation, the saved Work remains available to open later; the old owner is kept.

## One saved profile, independent choices

- **Driving:** Model drives or You drive.
- **Learning:** Off, or On with **Guided walkthrough** or **Guided practice**.
  Both support explanation cards and code examples. Walkthrough has no quizzes or
  required exercises; practice adds questions, exercises and feedback. The sentence
  below Approach previews the focused option, falling back to the selected one
  when focus leaves the row. Moving focus never saves a different choice. Neither
  approach changes Driving.
- Help is shown for user driving or Learning On; Model pause controls are
  hidden for user driving. Hidden preferences remain saved.
- Test controls explicitly apply only when code/tests are relevant. They do
  not require a non-code activity to create source files, guidance cards or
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

## Current-Work Options and invalidation

Options opens directly on the current Work's saved profile: inspect it or change
it midway through Work. There is no profile-scope selector or future-defaults
editor. Without a current Work, Options explains that a profile is chosen during
setup; permissions and learning memory remain available. **Edit intent and goals**
uses the same cancellable Work draft and saves only the current Work. Legacy
stored defaults remain readable for compatibility but are not inherited by setup.

Current-Work changes use its captured revision and invalidate obsolete owned
requests through the existing authority epoch. Turning Learning Off keeps paths,
cards, evidence and saved explanation readable. Turning it On does not revive
queued or checking actions; a new request must pass current eligibility. Driver
changes likewise cannot let an old editor/assessment response publish under the
new profile. Executing effects still require stop/drain before an affected
control can commit.

Permission scopes and optional user-wide learning memory remain separate.
Memory is on by default; a saved Off preference stays off. New learning Work
prompts before overriding Off, with an explicit choice to keep it off. Editing
an existing profile or creating goals never overrides
that preference or publishes observations. Every observation still needs review.

## Validation boundary

Focused deterministic Pi tests cover both drivers and all three effective
learning states, linked/standalone non-code setup, editable goals, cancellation,
automatic route setup versus explicit task start, current-Work isolation and ignored legacy defaults, retained hidden/TDD preferences and held
queue/editor/assessment invalidation. Keyboard and mouse tests use widths 38,
42, 64, 80 and 130 and short heights. These checks are not live terminal/editor
acceptance or minimum Node 22.19 validation. Shared route tests also cover
standalone goal questions, proposal versus acceptance, both drivers, direct
teaching from the task conversation and restoration without a hidden Plan.
See [integrated learning](work-learning.md) for the shared journey safeguards.
