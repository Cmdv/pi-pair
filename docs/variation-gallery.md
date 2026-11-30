# Browse the Work variations

In a pi-pair **source checkout** with dependencies installed, run `npm run gallery:install`. Open `/pair:start` in that checkout, go to **Home**, and use **Filter** (`f`) to find a Work by its code (e.g. `2A`) or a Plan by title (e.g. `Brief decisions`). Use **View** (`v`) to include finished items. Expand a Plan with Right to see its Works. Standalone examples are under **Without a plan**. Opening examples doesn't send requests. They are ordinary Works: answering, checking or starting a task isn't necessary to browse them.

## The 12 main Works

| | You drive | Model drives |
|---|---|---|
| With Plan, Learning off | **1A** — Code and You write | **1B** — Change card, handback and saved diff |
| With Plan, Learning on | **2A** — Walkthrough; **2B** — Practice, correct answer and an open You write card | **2C** — completed Walkthrough and a separate Build task with a handback; **2D** — Practice, unanswered Explain it back |
| Without Plan, Learning off | **3A** — standalone guidance on the Plan acceptance guard | **3B** — a delivered change followed by a blocked handback |
| Without Plan, Learning on | **4A** — goal-only Walkthrough; **4B** — Work-local outline, Practice with a failed then passed code check | **4C** — completed goal-only Walkthrough; **4D** — missed prediction with a follow-up review question |

**Start with 2A and 2C**. Open **Trace cadence** in each: the task brief belongs to the same Plan, but only 2C has completed it. In 2A open the step, read the first prose-only lesson, then go to the next lesson (**Read the policy**) and open its Cards. There is a plain Read card, an updated Code card, a follow-up card with its own conversation, and a separate step Reference. Compare with 2B’s practice steps or 1B’s Build cards. **Settings** shows each Work’s driver, help or pauses, and test settings; 1B has TDD with a saved handback cadence.

## Other states to inspect

| Find in Home | What to open |
|---|---|
| **Draft outline** (Plan) | Empty initial draft, no Works. |
| **Brief decisions** (Plan) | Four tasks in order: unanswered question, saved answer awaiting submission, brief ready to accept, accepted brief. |
| **5A · No goal yet** | Empty standalone Work; contrast with the goal-only 3A and the local outline in 4B. |
| **5B · Review setup** | Proposed learning setup awaiting acceptance. |
| **Finished Plan** / **5C · Skipped setup** | The Plan is closed but its linked Work is open; setup was skipped. |
| **5D · Finished · saved lessons** | Finished Work, Learning off, with an earlier walkthrough retained. |
| **5E · Code check needs changes** | Current failed check: the existing test restores `handback`; the exercise asks for `asked`. Compare with 4B’s passed check. |

## What the installer writes

The examples live alongside existing Plans and Works in this project’s normal **Pair workspace** (under the configured Pi agent directory). The installer resolves source anchors in `src/core/work/profile.ts`, `src/core/plans/plan.ts` and `test/status.test.ts` before writing. Build cards save real source excerpts; learning Code cards link to the relevant lines. Reports, learner replies, and before/after histories are **illustrative examples**, not actual edits, test runs, or observations about you. The installer does not change those files, start model sessions, or seed global learning memory.

One transaction adds the 5 Plans and 17 Works. Running it again leaves existing examples, including your edits, alone; if only part of the gallery remains it refuses to overwrite or refill it. To remove examples, use **Home → Manage → Delete** on their Works first, then their Plans. For a separate demo workspace, use the same `PI_CODING_AGENT_DIR` for the installer and Pi (the directory must already exist).
