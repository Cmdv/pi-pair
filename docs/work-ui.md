# Work conversation and footer policy

## Conversation

Work retains user/model messages, inline notes, and `edit`/`write` tool calls.
Reads, commands and helper tools remain available in native Pi chat, not Work.
Thinking is never stored as a conversation row: the native prompt dock provides
one live activity indicator, which disappears when the run ends.

File-change rows keep original paths so terminals can recognise links. Clicking
anywhere outside a terminal-handled link, or pressing Enter/Tab on a focused row,
toggles content/diff and output **in place**. Clicking again collapses it; it does
not navigate to Chat. A blank line follows each file change, not each message.

A successful `pair_report` is shown as **Handed back** or **Blocked**, followed by
a Markdown summary and separate **Checks** and **Changes** sections when present.
Report fields survive resume; older flattened reports get the same presentation.

## Footer action matrix

The driver is **Model driving** (`driver: model`) or **User driving** (`driver:
user`). Learning depth, help level, test settings and pause size do not add footer
actions; they shape the conversation instead. In particular, a small model
checkpoint is not a task handback.

| Task/work state | Model driving | User driving |
| --- | --- | --- |
| Running, starting, or queued (including native Pi activity) | View changes, if any | View changes, if any |
| Not started | Write first prompt | Write first prompt |
| Started; paused, aborted, checkpointed or blocked | Continue; View changes, if any | Check progress; View changes, if any; Continue; Finish |
| Same user-driven state, with open guidance notes | — | Check my changes instead of Check progress; remaining actions as above |
| Handed back (`implemented` report) | Review changes (Check progress if none); Continue; Finish | Review changes (Check progress if none); Continue; Finish |
| Task complete, work still open | Review changes, if any; Reopen task | Review changes, if any; Reopen task |
| Work closed | Review changes, if any; Reopen work* | Review changes, if any; Reopen work* |
| Task needs plan approval | View task plan | View task plan |

- **Finish** means **Mark task complete** for a plan task or **Close work** for
  standalone work. Model-driven completion is offered only after handback;
  user-driven completion is available once work has started and is idle.
- A blocker is a pause, not completion. **Continue** sends the next model turn;
  users can also type a decision or further instructions in the prompt.
- Plan-backed work adds **Choose task** and **View plan** in every state, including
  while running. Standalone work has neither.
- *On a closed plan whose selected task is complete, **Reopen task** replaces
  Reopen work; reopening it also reopens the plan.
- Task overview offers **View plan**, **Close/Reopen work** (only when idle), and
  **Back**. Opening an unstarted task starts its work turn automatically; viewing
  the plan or a plan task does not start work.
- Review dialogs use the same completion/continue eligibility. No completion or
  close/reopen action is offered while a run is active or queued.

## Attached plan browsing

Once a plan is used by Work, Plan and task screens are read-only. They retain the
plan goal, task list, task text, saved questions/answers, expandable model brief,
Next task/Back navigation, and Show file. They do not offer Add task, Ask, Answer,
Approve, Start work, editing, deletion or plan close/reopen controls. The prompt
routes to ordinary Chat, with no planning-tool authority. **Back to work** returns
to the existing Work view without starting another turn.

Plans still being authored retain their normal planning actions and prompt
routing; the read-only restriction applies to plans already attached to Work.
