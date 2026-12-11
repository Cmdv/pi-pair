# Learning in Work

Turn **Learning** on when creating Work, or in **Settings**. It works with either
implementation driver and with or without a Plan.

## Choose an approach

- **Explain with examples:** short explanations, code examples and source highlights.
  No required quizzes or exercises; ask for practice if you want it.
- **Practice with feedback:** explanations plus questions or small coding exercises,
  with feedback on your reasoning and saved changes.

With **Code writer: Human**, you write the code with guidance. With **Model**,
practice normally asks you to explain or predict what the model's code does;
you can offer to write an exercise yourself. Learning never silently changes
the driver or authorizes implementation. Ask separately for code changes, or choose
**Model implements step** on a coding Exercise, **Model implements steps** in
**Manage lesson**, or **Model implements task** in **Manage task**. Each is an
explicit, scoped handoff; none changes the Work's driver.

When you write the code, **Help level** controls how answers begin: **Hints**,
**Examples** or **Solution**. Switching to Model keeps that preference but does not use it. You can still ask for a clearer explanation or more help.

## Start with the task or goal

With Learning on, each task opens on its Lessons. A standalone goal can have
Lessons without a task list. Pair uses your goal and the task brief, and asks
what you want to learn if the outcome is unclear. There is no setup to accept.
On a fresh task, the **Start learning** button above the brief turns green when
it's ready. Browsing the task does not start learning.

The task page has **Manage task** and **Manage Work**. A Lesson reader has
**Manage lesson**, without redundant Lessons or Tasks buttons; the panes,
keyboard navigation and **Esc** still let you browse. Learning preferences stay
in **Settings**; the new menus do not change them.

## Read a Lesson

Click a saved Lesson, or highlight it and press **Enter**, to see its Steps and
conversation without starting a request. If
the current Lesson still needs preparation, choose the green **Start lesson**
button or use the same action in the page bar. A Lesson can contain:

| Step | What you do |
| --- | --- |
| **Read** | Read an explanation or example. |
| **Code** | Inspect a source example; Enter opens its location in a connected editor. |
| **Question** | Choose one answer and read the feedback. |
| **Exercise** | Make the guided change yourself, then check your saved files. |

Use arrows to move through the reader and **Page Up / Page Down** to scroll.
The page bar shows the actions available for the selected Step. Ask questions in
that Lesson or Step's conversation so the model can respond in context; task chat
is a separate discussion. Check the prompt's **Step N** or **Lesson N** destination
before sending. Asking a question or discussing an option is not a request to
implement the model's recommendation; ask explicitly when you want file changes.

## Answer a Question

In the Lesson reader, arrows move focus without answering. **Enter**, **Space**
or a click on a choice submits it immediately. There is one attempt, and the
answer and feedback remain visible afterwards.

Either outcome finishes that Question. A wrong answer does not automatically
insert a review Lesson or advance you; ask about the feedback if it is unclear.

## Choose model assistance

Choose **Model implements step** beneath a pending native Exercise to hand over
only that Exercise. The button follows short text and stays visible at the bottom
when the text scrolls. **Manage lesson** → **Model implements steps** hands over
all pending coding Exercises in the current Lesson, not Questions or other Lessons.
Review the captured scope in the confirmation before starting.

A successful Exercise handoff marks its captured Exercises **implemented**, without
a practice pass, assessment evidence or automatic advancement. A stopped, blocked
or read-only request leaves them pending. You still choose **Next lesson** yourself.
Past Lessons remain read-only.

On the task overview, **Manage task** → **Model implements task** implements the
approved task requirements, saved decisions and research, including requirements
not yet taught. It does not fabricate Exercise completion, answer Questions, teach
future Lessons, advance learning or accept the task. Review the delivered files,
then choose **Mark task completed** separately when you accept the result.

Confirmations start on **Cancel**. **Esc** or Cancel returns to the parent menu
with its selection and scroll position intact. Only the final positive confirmation
is green; opening a menu or implementation confirmation does not start a request.

Previously saved worked examples remain readable. **Let me try this step** restores
an Exercise from a worked example. A missing example must be prepared before it
stops blocking Next. Showing an example never changes files, submits a check or
counts as a pass. Questions keep their own checks.

## Complete an Exercise

1. Read the guidance and open the named file. You write the requested change.
2. Save the Exercise's one pinned target file. Nothing is assessed merely because you saved.
3. If the criteria need test output, choose **Attach output** and paste only the
   results you want included. Pair does not run commands or import chat into a check.
4. Choose **Check my changes**. Pair checks that saved target and any explicitly
   attached output. Feedback must distinguish what source shows from what you report.

Native Exercises capture only the pinned file: other repository saves cannot wake
its button, enter its saved-files consent or be sent to its grader. Multi-file work
belongs in separate Exercises. Historical multi-file results remain readable; legacy
Steps and Work-wide review keep their existing inputs.

A first check still requires a real target change; output alone cannot pass it. After
a failed check, **Attach output** can enable another check of the same saved revision
with new evidence—no meaningless edit is needed. Identical output does not enable a
retry. Output is bound to its Work, Step, guidance and saved revision: if the target
changes, attach it again. Cancel does not submit anything. Submitted output stays
with that attempt and is labelled **learner-reported, not run by Pair**.

If a native Exercise's requested change is no longer needed, choose **Approve step**
from its page bar and confirm. Pair marks that Exercise as approved without changing
files or recording a pass. Its guidance and any earlier feedback stay available.
You still choose **Next lesson** yourself.

With an editor companion, Pair confirms buffer state before checking. Unsaved
buffers, a disconnected expected editor or missing buffer-check support block
the check; save, reconnect or update the companion first.

If you intentionally work without an editor companion, **No editor attached**
offers **Check saved files only** for that check. It cannot see unsaved buffers,
so save everything yourself before using it. This is not an override for a broken
or disconnected expected editor.

A cancelled check or code changed during checking does not record a pass. A
reported pass must finish saving and still match the source before it can count.
Model-written code and passing checks are not claims that you independently
understand the subject.

## Move on when ready

Use Up and Down in the Lesson reader’s left rail to show another available Lesson
and its chat. From the Task page, **Open current exercise** goes straight to the
pending Exercise; **Continue current lesson** opens a pending Question or the
lesson itself. Both are reading actions, even when another Work owns the Pi
conversation. Esc returns to the overview. On Home, use **→** on a Plan to
select its child Work; **Enter** reopens it. Paused Work keeps its saved progress.

**Next lesson** turns green when it’s ready to use. Every Question needs an
answer. A native Exercise stops blocking Next with a valid pass, a successful model
implementation, a prepared worked example, or your explicit approval. Read and Code Steps need no submission.
Choosing **Next lesson** opens the next Lesson and starts preparing it. It does
not finish the Work task or make a Git commit. On the final lesson of a task,
**Return to task review** finishes the path and returns to the task brief and
Task chat. **Review deliverable** opens the requirements for comparison;
its **View recorded changes** action shows model intervals for that task, not
a diff of everything you wrote. Review before accepting; finishing the Work
and optionally its Plan are separate decisions.

Changing the learning preference does not remove checks from an existing Lesson.
Turning Learning off keeps saved Lessons and feedback readable, without teaching
or assessment actions. **Manage task** → **Mark task completed** is your explicit
acceptance, separate from learning. **Reopen task** makes it active again.
You can continue learning after delivery is accepted;
implementation in finished Work still requires reopening it.

[Plans and Work](work-ui.md) · [Learning memory](learning-memory.md) · [Saved data](workspace-storage.md)
