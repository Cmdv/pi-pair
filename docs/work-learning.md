# Learning in Work

Turn **Learning** on when creating Work, or in **Settings**. It works with either
implementation driver and with or without a Plan.

## Choose an approach

- **Guided walkthrough:** short explanations, code examples and source highlights.
  No required quizzes or exercises; ask for practice if you want it.
- **Guided practice:** explanations plus questions or small coding exercises,
  with feedback on your reasoning and saved changes.

**You drive** means you write the code with guidance. With **Model drives**,
practice normally asks you to explain or predict what the model's code does;
you can offer to write an exercise yourself. Learning never silently changes
the driver or authorizes implementation: ask separately for code changes.

The Help setting controls how answers begin: **Hints**, **Examples** or
**Solution**. You can still ask for a clearer explanation or more help.

## Review the learning setup

Pair first clarifies what you want to learn. Review the proposed goals and,
where there are tasks, which ones should **Learn** and which should **Build**.
Accept the setup when it matches your intent, or use **Edit learning** to change it.

A standalone goal can have Lessons without a task list. If you want an outline,
ask for one. A linked Work uses its Plan's tasks; learning setup does not rewrite
the shared Plan.

## Read a Lesson

Select a Lesson to see its Steps and conversation. **Write lesson** prepares an
untaught Lesson. A Lesson can contain:

| Step | What you do |
| --- | --- |
| **Read** | Read an explanation or example. |
| **Code** | Inspect a source example; Enter opens its location in a connected editor. |
| **Question** | Choose one answer and read the feedback. |
| **Try** | Make the guided change yourself, then check your saved files. |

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

## Complete a Try

1. Read the guidance and open the named file. You write the requested change.
2. Save the files you changed. Nothing is assessed merely because you saved.
3. Choose **Check my changes**. Pair checks the saved code and leaves feedback.
   If the result needs changes, discuss it or update your code and check again.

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

**Next lesson** is your action. It becomes available after every Question has an
answer and every Try has a valid pass; Read and Code Steps need no submission.
It does not finish the Work task or make a Git commit.

Changing the learning preference does not remove checks from an existing Lesson.
Turning Learning off keeps saved Lessons and feedback readable, without teaching
or assessment actions. You can continue learning after delivery is accepted;
implementation in finished Work still requires reopening it.

[Plans and Work](work-ui.md) · [Learning memory](learning-memory.md) · [Saved data](workspace-storage.md)
