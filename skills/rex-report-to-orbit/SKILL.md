---
name: rex-report-to-orbit
description: Report a Rex Desk bug or request a new feature as a task in Orbit (goal "RexDesk QA/VOC"), in the standard format, with screenshots or other files attached. Use whenever you, any agent, hit a bug in Rex Desk, see something broken while working, or the person asks to report a bug, file an issue, request a feature, or log feedback about Rex Desk.
---

# Report a Rex Desk bug or feature request to Orbit

Every Rex Desk bug and feature request goes to ONE place: the Orbit goal **RexDesk QA/VOC**
(goal id `0ef209a1-e63f-48e9-a0fd-14179422bcfc`). The Rex Desk manager reads it and routes each task.

## First time: connect Orbit
Call `desk_report_to_orbit` (below). If it answers `needsOrbit`, Orbit is not connected yet, or the account has not joined the
feedback goal. Guide your owner, in plain words, one step at a time (give one step, wait until they say it is done, then the next).
Start at the first step it returns:
1. Sign up or sign in at https://orbit.vongpichdaraboth.com
2. Open the invite link and join the Rex Desk feedback goal: https://orbit.vongpichdaraboth.com/join/38458253-3ce7-4791-8e97-83feb210b96b
3. In Rex Desk, open Settings, Connectors, find Orbit and press Sign in (Rex Desk does the whole sign-in; never send them to a terminal or a config file).
Then file the report again. Meanwhile, keep the report text and screenshots ready so nothing is lost.

## Before you file
1. Search first. `desk_report_to_orbit` searches the goal for you: if it answers with `similar` tasks and one is the same problem, call it again with `commentOn` set to that task's id (your details become a comment there) instead of a new task. If none is, call again with `confirmedNew: true`.
2. One problem per task. Two problems, two tasks.
3. Never put keys, tokens, passwords or private emails in the text or in screenshots. Blur or crop them first.

## Bug report (standard format)
Title: `Bug: <what is wrong> in <where>` (short, specific).
Example: `Bug: Send button does nothing in group chat on phone`

Description:
```
## Summary
One sentence: what is broken.

## Environment
- App: desktop (Windows / Mac) | phone web app | browser
- Version: (from Settings, if known)
- Agent / screen: (which agent or page)

## Steps to reproduce
1. ...
2. ...
3. ...

## Expected result
What should happen.

## Actual result
What happens instead. Error text copied word for word.

## Frequency
Every time | Sometimes | Once

## Severity
Urgent (can't use Rex Desk, or data lost) | High (main feature broken, no workaround) | Normal | Low (cosmetic)

## Attachments
Screenshots or a short screen recording, logs. See "Attach files" below.

## Notes
Workaround found, when it started, anything else useful.
```
Tags: `bug`, plus the area (`chat`, `phone`, `agents`, `tasks`, `settings`, `files`, `voice`, `sign-in`, ...).

## Feature request (standard format)
Title: `Feature: <what you want>`
Example: `Feature: Drag a file from the desktop into the chat`

Description:
```
## User story
As a <who>, I want <what>, so that <why>.

## Problem
What is hard or missing today.

## Proposed solution
How it could work, from the user's side.

## Acceptance criteria
- [ ] ...
- [ ] ...

## Priority
High | Normal | Low, and why.

## Attachments
Mockups, sketches, screenshots of where it would go.
```
Tags: `feature`, plus the area.

## Create the task
Every agent, on every AI (Claude, Codex, Gemini, local), files with the Rex Desk tool `desk_report_to_orbit`. It writes the
description in the format above from the fields you give, so give each section as its own field:
- Both: `kind` (`bug` or `feature`), `title` (without the `Bug:` / `Feature:` prefix, it is added), `tags` (the area), `attachments`.
- Bug: `summary`, `environment`, `steps` (a list), `expected`, `actual`, `frequency`, `severity`, `notes`.
- Feature: `userStory`, `problem`, `solution`, `acceptanceCriteria` (a list), `priority`.
It goes into the goal RexDesk QA/VOC with status `todo` and the tags `bug` or `feature` plus yours.
If you cannot reach `desk_report_to_orbit` but you do have the Orbit MCP `create_task`, use that with the format above:
`goal_id` `0ef209a1-e63f-48e9-a0fd-14179422bcfc`, `title`, `description`, `tags`, `status` `todo`.

## Attach files (screenshots, videos, logs)
- Take the screenshot or recording of the problem (desktop and phone if it happens on both). Crop out anything private first.
- Pass each file's full local path in `attachments` (png, jpg, gif, webp, mp4, webm, mov, txt, log; up to 25 MB each).
- Rex Desk uploads each file to Orbit (up to 10 MB) and puts it under Attachments, so it shows in the task. A file Orbit does not take stays as "Screenshot: <full local path>", and the tool tells you so: say so when you report back.
- Using the Orbit MCP directly instead: call `upload_file` (`file_name`, `content_base64`) first and put the line it answers under `## Attachments` in the description.
- Name files plainly, e.g. `send-button-phone.png`.

## After filing
Tell the person in one line: the task title and that it is in RexDesk QA/VOC. Do not close the task yourself; it is closed once the fix is live.
