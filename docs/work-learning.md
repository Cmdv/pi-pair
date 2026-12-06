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
**Implement me this step** on a coding Exercise for a one-step handoff.

When you write the code, **Help level** controls how answers begin: **Hints**,
**Examples** or **Solution**. Switching to Model keeps that preference but does not use it. You can still ask for a clearer explanation or more help.

## Start with the task or goal

With Learning on, each task opens on its Lessons. A standalone goal can have
Lessons without a task list. Pair uses your goal and the task brief, and asks
what you want to learn if the outcome is unclear. There is no setup to accept.
On a fresh task, the **Start learning** button above the brief turns green when
it's ready. Browsing the task does not start learning.

Choose **Turn learning off for this task** to open its normal chat. This sends
nothing, leaves sibling tasks alone and does not change who writes the code.
Turn learning back on to resume your saved lessons and checks.

## Read a Lesson

Select a Lesson to see its Steps and conversation without starting a request. If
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
is a separate discussion. Check **Send to** before sending.

## Answer a Question

In the Lesson reader, arrows move focus without answering. **Enter**, **Space**
or a click on a choice submits it immediately. There is one attempt, and the
answer and feedback remain visible afterwards.

Either outcome finishes that Question. A wrong answer does not automatically
insert a review Lesson or advance you; ask about the feedback if it is unclear.

## Hand over one coding Step

Choose **Implement me this step** beneath a pending native Exercise to have Pair
implement its guidance in the actual project files. The button follows short
text and stays visible at the bottom when the text scrolls. This hands over only
that Exercise, not its siblings, and does not change the Work's driver.

A successful implementation marks it **implemented**, without a practice pass,
assessment evidence or automatic advancement. A stopped or blocked request leaves
it pending. You still choose **Next lesson** yourself. Past Lessons remain read-only.

On the task overview, **Show me this lesson** and **Show me this task** still show
worked examples rather than changing files. A task choice also applies to Exercises
in newly taught Lessons. **Let me try this step** restores an exercise from a worked
example. A missing example must be prepared before it stops blocking Next. Showing
an example never changes files, submits a check or counts as a pass. Questions keep
their own checks.

## Complete an Exercise

1. Read the guidance and open the named file. You write the requested change.
2. Save the files you changed. Nothing is assessed merely because you saved.
3. Choose **Check my changes**. Pair checks the saved code and leaves feedback.
   If the result needs changes, discuss it or update your code and check again.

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
and its chat. Browsing does not advance the path or unlock future Lessons.

**Next lesson** turns green when it’s ready to use. Every Question needs an
answer. A native Exercise stops blocking Next with a valid pass, a successful model
implementation, a prepared worked example, or your explicit approval. Read and Code Steps need no submission.
Choosing **Next lesson** opens the next Lesson and starts preparing it. It does
not finish the Work task or make a Git commit.

Changing the learning preference does not remove checks from an existing Lesson.
Turning Learning off keeps saved Lessons and feedback readable, without teaching
or assessment actions. You can continue learning after delivery is accepted;
implementation in finished Work still requires reopening it.

[Plans and Work](work-ui.md) · [Learning memory](learning-memory.md) · [Saved data](workspace-storage.md)
