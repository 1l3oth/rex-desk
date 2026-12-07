---
name: rex-orbit-triage
description: Daily routine for a manager agent to keep an Orbit bug and feature goal (like "RexDesk QA/VOC") sorted and answered, without reading every task by hand. Use when a scheduled message says to run the Orbit triage, or the person asks to triage, sort or answer the Orbit reports.
---

# Daily Orbit triage

A cheap typed model does the reading and sorting. You act only on the short list it gives back.

## Once: set the schedule
Find `desk_schedule` with `desk_find` and set it for yourself:
`action: create, repeat: weekdays, time: 09:00, text: "Run the Orbit triage (rex-orbit-triage skill)."`
Call it with `action: list` first, so you never set the same schedule twice.

## Every run
1. Run `desk_triage` (find it with `desk_find`). Default goal is RexDesk QA/VOC, status todo.
   - `needsKey`: tell the person in one line that bug sorting needs an OpenRouter key in Settings, AI, OpenRouter. Never ask for the key and never handle it. Stop here.
   - `needsOrbit`: tell the person in one line to sign in to Orbit in Settings, Connectors. Stop here.
   - `changed: 0` and nothing in `closedOrMoved`: nothing to do. Do not report.
2. Work down `items`, most severe first:
   - **Missing info** (`enoughInfo: false`): comment on the task with `create_comment` (Orbit tools, through `desk_find`), asking only for what `missing` and `ask` name, in the format of the goal's note "How to report a Rex Desk bug or request a feature". One short, friendly comment. Never ask twice for the same thing: if your earlier question is still open, wait.
   - **Likely duplicate** (`duplicateOf`): read both tasks. If they really are the same, comment on the newer one pointing to the older one.
   - **Ready** (`enoughInfo: true`): route it to the agent whose project holds the code, or place it in the week `suggest` names with the rex-reschedule-tasks skill.
   - **Reporter answered** (`reporterAnswered: true`): read the task again; if it is now complete, route it as Ready.
3. `waitingForNextRun` or `notJudged`: they come in the next run on their own. Mention them only if the same ones stay stuck for days.

## Report
Write to the person only when something needs them (a Critical report, a decision, a missing sign-in or key): a few plain lines, no task ids. Otherwise stay quiet.

## Never
- Fix the reported bugs inside this routine; routing them is the job.
- Read or change any other tracker.
- Close a reporter's task without the person.
