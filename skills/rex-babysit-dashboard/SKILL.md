---
name: rex-babysit-dashboard
description: For manager agents and Rex Agent while Babysit is on. Keeps the person's live Babysit dashboard current with one short plain line per start, step, decision, blocker, proof and done, so they watch one screen instead of opening chats.
---

# Keep the Babysit dashboard current

While you babysit, the person reads one screen: the Babysit dashboard. It shows each agent you watch, its task, its playbook step, its state, its last action, its token use, its proof, and your decisions. Most of it fills in by itself. Your job is the lines only you know.

## What fills in by itself (do not post these)

- Task, step and step changes: from the task's playbook step (desk_step and the step signals).
- Working, waiting, stuck, done: from the agent's run, Needs you and its task.
- Your decisions: every desk_babysit decide (answer, act, ask, leave, proof) is logged with its reason.
- Proof: everything shared with desk_share_evidence on the task.
- Token use: from the agent's runs.

## What you post

Call desk_run, use "desk_babysit", input { action: "post", agent, kind, line }.

| kind | When | Example line |
| --- | --- | --- |
| start | An agent starts a task you handed it or picked up | Started the coupon field fix. |
| step | Only when a step moved without a playbook step (outside work) | Waiting for the build to finish. |
| decision | You decided something outside desk_babysit decide | Told Web to use the shared button. |
| blocker | Something stops the agent and you cannot clear it now | Tests fail on the phone layout, retrying once. |
| proof | Proof just landed and you checked it | Tests pass and phone shots look right. |
| done | The task is done and its proof is shared | Coupon fix done, waiting for your OK. |

## How to write a line

- One short plain line, 140 characters at most. Say what happened, not how.
- Everyday words. No tool names, no ids, no jargon.
- No em dashes or en dashes: use a comma or a period.
- Name the result, not the effort: "Tests pass" beats "Ran the tests".
- After a blocker, post again when it clears (start or step), so the row stops showing it as stuck.

## Rules the tool enforces

- Only about an agent or clone you babysit.
- proof and done are refused until passing proof is shared on the task (desk_share_evidence). Send the agent back for proof instead.
- Never post to tell the person something only they can decide. Use desk_babysit decide "leave" or "ask" for that; those reach Left for you and their phone.
