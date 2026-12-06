# Decisions inbox

The Aero board panel in the right sidebar has two tabs: **Boards** and **Autonomy**. Autonomy holds
the Autonomy controls and the decisions inbox of the selected local project. The tab shows a count
of pending decisions, and so does the sidebar's Aero boards icon.

## What is pending

Pending items are read from live state on every refresh; nothing is copied into a queue. The
inbox rereads after usage updates, edits under `.aerofortress/kanban`, and every decision or
Autonomy controls change, also while only the sidebar badge shows it.

| Kind     | Pending while                                                                                                                                                          | Decided through                                                                                                            |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Delivery | the card's run is in Review with proof and no evaluation                                                                                                               | the existing evaluation (`evaluateAeroAutopilotDelivery`): verified SHA, card fingerprint, approval and CI rules unchanged |
| Question | a card clarification has no answer                                                                                                                                     | the existing `kanban_card_answer` mutation                                                                                 |
| Credit   | the credit window is `ask` (outside nights and the free window, no work block), only credit stands between the project and a run, and weekly usage is below the budget | Approve: the existing `work-block` mutation, bound to the verified account and quota reset. Deny: recorded only            |

Credit is account-wide, like the work block it approves. A credit request is one per local day of a
quota week, identified by its quota reset and that day; readings of one window up to 60 s apart are
the same request. Its decision is shown in the inbox of every project and applies to all authorized
projects. An approval ends at the chosen time (two hours after approving when the time is left
unchanged) and never after the quota reset. A denial settles the request for the rest of that day.
An approval settles it only while the block it started is the running one: once that block expires
or another one replaces it, the request is pending again. No request is shown once weekly usage has
reached the budget, since approving could not start a run.

Every item takes an optional comment. Delivery evaluations and question answers made from the
card itself go through the same main-side decide path, so they are logged too; the renderer's
generic Kanban mutation refuses `kanban_card_answer`. A work block
approved from the Autonomy controls form is recorded in the controls history, not in Decided.

## The log

Each decision is appended to `<userData>/aero-autonomy/decisions.json` (private, `0600`): kind,
project (empty for credit), reference, label, choice, comment, time, and for credit the request,
the approved end time and the history entry of its work block. The file is written under a lock
and atomically. A missing file is an empty log; an unreadable or invalid file refuses every
decision before its effect and is never overwritten. The one exception is **Resume saved
evaluation**, which finishes an action its evaluation receipt already recorded and then reports
that it could not be logged.

No effect lands without a record:

- A delivery or answer is logged as `pending` before its effect, then settled, or marked `failed`
  with the reason. An entry still `pending` means the app stopped while applying it.
- A credit decision rereads the controls and the quota reading under the log lock, so two windows
  deciding one request serialize: the second sees the first and is refused as no longer pending.
- A credit approval is applied under the log lock; when its entry cannot be written, the block it
  started is ended again and the error is shown. If ending it fails too, Aero autonomy stops like the
  controls' stop (in memory, every autopilot run, then in `control.json`) and the error names both
  failures. When saving that stop fails as well, the error says the stop lasts only until the app
  restarts.

Past 2 MB, the oldest entries move to `decisions-<time>-<uuid>.json` beside it until the file is
under 1 MB (at most the newest 200 stay); nothing is deleted. The controls history archives the same
way.

## Decided and reopen

**Decided** lists the entries still in `decisions.json`, newest first: this project's deliveries and
answers and every credit decision, with what was chosen, when, and the comment. Archived entries in
`decisions-*.json` are kept but not listed. Reopening sets `reopenedAt` and never removes the entry.

- A credit decision can be reopened from any project while its request is the current one, or while
  the block it approved is still running. Reopening an approval ends its block only if that block is
  still the one it started (compared inside the controls lock); a block started since is left alone.
  A reopened request becomes pending again.
- Deliveries cannot be reopened: a merge is published and the other choices closed the PR.
- Answers cannot be reopened: they are stored on the card. Neither reopens from another project.
- Decisions that were not applied cannot be reopened.

The inbox shows why reopening is unavailable instead of hiding the entry. A decision, a reopen or a
change in the Autonomy controls refreshes both the controls and the inbox.

## Report only

**Report only** is a personal, per-project flag stored in the autonomy controls
(`control.json`, `reportOnly`, with a history entry). Its items stay listed, are labelled
"Waits for the morning report", and do not count toward either badge. The morning report that
reads this flag is not part of this fork yet.

## Code

- `src/shared/aero/aero-decisions.ts`: entry, log and input schemas; inbox types.
- `src/shared/aero/aero-decision-rules.ts`: pending derivation, credit request, reopen rule.
- `src/main/aero/autonomy/aero-decision-log.ts`: the log store.
- `src/main/aero/autonomy/aero-autonomy-snapshot.ts`: controls, reading and start decision of a root.
- `src/main/aero/autonomy/aero-decision-inbox.ts`, `aero-decision-actions.ts`,
  `aero-decision-credit.ts`: read, decide, reopen.
- `src/main/ipc/aero-decisions.ts`: `aeroAutonomy:decisions`, `aeroAutonomy:decide`,
  `aeroAutonomy:reopenDecision`.
- `src/renderer/src/components/aero/board/aero-decision-inbox-store.ts`: the shared inbox read.
- `src/renderer/src/components/aero/board/AeroDecisionInbox.tsx` and its siblings.
