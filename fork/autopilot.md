# Autopilot verification

The verifier checks a candidate independently. The board also offers a manually approved
Claude runner that delivers a draft PR. Human evaluation can merge the exact verified commit, request changes or discard the delivery.
Automatic dispatch and deployment remain pending.

```sh
orca aero autopilot verify --path /path/to/repo --board autopilot --card card-id \
  --branch candidate --base origin/main --bindings /path/to/bindings.json --json
```

The repository must have an explicit `.aerofortress/autopilot.toml`, a clean working tree,
and a card with current readiness and acceptance criteria. `--base` defaults to the policy's
`origin/<base_branch>`. Both revisions are resolved to full commit IDs before checks run.
The candidate must descend from the pinned base and contain at least one new commit.

Bindings are data, never executable commands:

```json
[{ "index": 1, "test_path": "tests/value.test.cjs", "test_name": "value is enabled" }]
```

The verifier creates an independent temporary clone with no shared object hardlinks, checks out
the exact candidate, and runs the captured policy's checks there. It checks each test binding
against a regular, bounded blob at that commit, requires the test name in that blob and a passing
`checks.test`. This preserves Aero's binding contract; it does not establish the semantic quality
of a test. Every acceptance criterion must have a valid binding.

The source board, policy, NYA files and Git controls are fingerprinted and rechecked between
phases. Changes to protected paths, NYA or Aero controls are refused. Replacement refs and grafts
are refused. Git hooks, external transports, fsmonitor, replacement objects and inherited Git
configuration overrides are disabled for the verifier's Git commands. The configured user judge
performs NYA before repository commands; absence of NYA at the base is reported explicitly.

`fully_proven` is computed by the host. Missing checks, stale readiness or specification, failed
checks, missing bindings and missing regression proof keep it false. Bug cards currently need
the policy's E2E check to pass; the RED/GREEN fallback remains a subsequent runner slice.
An unproven result exits with status 1. An execution or integrity failure is an error, never a pass.

Use this command only on a trusted local repository: its policy contains executable shell commands.
The temporary checkout and bounded process execution are not an operating-system sandbox.
Each policy phase ends its remaining descendants before integrity checks: a gated native
kill-on-close job on Windows, or an owned process group on POSIX. Windows refuses execution
when the required native job API is unavailable.
Commands can access the user's files. Control changes are detected and stop execution; the verifier
does not overwrite concurrent user edits to restore them. Temporary clone data is removed on exit.
WSL/SSH execution remains pending. This command alone does not complete roadmap item 2.4.

## Manually approved runs

Open a card in the Aero board, triage it, resolve its questions and select **Approve and run**.
The repository policy must explicitly allow `pr` or higher, include the board and enable Kanban.
Approval captures the exact card fingerprint, optional comment, time limit and estimated USD
ceiling. Editing the task, specification, attachments or answers invalidates that approval.
Dependencies must be complete; high-risk cards are refused. This human-only operation is not
exposed through agent MCP tools.

The app creates a private independent repository and worktree outside the source project.
Claude receives the approved task, copied attachments, knowledge pack and NYA recall. Its MCP
server exposes only read operations. The process has a deadline and Claude cost ceiling, records
reported usage, and reports unknown usage explicitly on interruption. These restrictions do not
make repository commands an operating-system sandbox; run only trusted projects and policies.

The app verifies the committed result in another clean clone, checks that the remote base has
not moved, pushes only the exact verified SHA to a new run-specific branch and opens a draft PR.
Publication never overwrites an existing branch. The card moves to Review with the host-computed
proof and SHA. Run receipts remain under the app's `aero-autopilot` data directory after disposable
code is removed. The original source code and checkout are preserved.

**Stop run** terminates owned agent/check processes before publication. Once publication starts,
the app completes its bounded delivery reconciliation; it cannot undo a push already accepted by
the remote. After a crash, **Recover interrupted run** checks same-host process ownership and,
for publication, queries the exact repository, branch and SHA before releasing the slot. An
ambiguous branch-only delivery stays blocked for manual inspection rather than starting again.
Existing deliveries cannot be rerun until reviewed. RED/GREEN bug proof, deployment, a global
budget/stop center and automatic dispatch are subsequent slices.

## Evaluate a delivery

A card in Review offers **Merge verified commit**, **Request changes** and **Discard delivery**.
The same choices appear in the decisions inbox, and every evaluation is logged there
(see [decisions-inbox.md](./decisions-inbox.md)).
Merging requires complete host proof in the private run receipt, agreement with the current card
and the original approval, matching GitHub repository/branch/head/base, and a clean merge verdict.
A private repository constructs a merge commit whose tree equals the verified candidate and
whose parents are exactly the approved base and candidate. Publication uses an exact old-base
lease; because the old base is a parent, it always preserves history. A concurrent base advance
rejects the push atomically. Protected branches and repository rules are refused before publication;
server refusal never falls back to a GitHub merge that could combine unverified changes.
Only the `merge` strategy is supported here; squash/rebase require a different proof. Human approval may merge a `pr`
level delivery, but the current policy must remain valid and enabled. The merge strategy and CI
requirement come from the policy captured before the agent started, even when that file is personal
and untracked. Any current policy change refuses a new merge. Runs created before policy capture
cannot be merged through this surface.

CI is required by default. No check results means no CI proof. On repositories with disabled CI,
you can explicitly select **Use the recorded local proof instead of CI** and provide a comment;
this waiver is recorded. It does not bypass GitHub branch protections or permit incomplete local
proof. Drafts are made ready only after prechecks and are returned to draft when a subsequent
merge check refuses them. Deployment is not started by evaluation.

Request changes requires feedback, closes the verified PR and stores the feedback as an answered
clarification for the next run. The card returns to Backlog with stale readiness. Discard closes
the PR, preserves its outcome/history and moves the card to Done. Both refuse a changed PR head.
Merge/discard outcomes cannot be approved for another run through the same card.

Evaluation records its intent before remote mutations and preserves confirmed remote results
before the board transaction. After an uncertain remote operation, the card restores the saved action/comment/CI choice.
**Resume saved evaluation** checks the remote read-only. It can record an already integrated
commit after a concurrent card edit, but clears proof for the current task and keeps it in Backlog
for fresh triage. A prepared merge is checked by exact parents/tree and reachability from the
remote base. If the base advanced without that merge, a new evaluation is permitted. A precheck refusal before any remote mutation permits a different choice. App
and cross-process execution locks prevent evaluation from moving the base during another run.

## Credit windows and the weekly reset

Aero-owned work uses Orca's native Claude weekly reading for the exact launch account.
Weekday nights run from 22:00 to 08:00 local time: Monday 20%, Tuesday 40%, then
20 points per weekday, capped at the configured weekly budget. From Friday 17:00
to Sunday 04:00, the free-window ceiling can be set separately, including 100%.
An active temporary ceiling still restricts the free window.

Outside those windows, approve a work block in Autonomy controls. An active block
lifts the ceiling to the configured weekly budget, which also overrides a weekday
night's slower pace; it does not change the free window, which keeps its own ceiling.
Approval is bound to the verified account and quota reset; it cannot carry into a later
week. Every running window ends at its admitted deadline or the quota reset, whichever
comes first. The reserve shown is what the configured weekly budget leaves you.

A new quota week waits for a direct human message sent from the local Orca window to
Claude under the same account, counted at the time it was submitted. The week starts
only after every weekly window has reset. Queued messages do not count, because the host
can recreate a queued card long after it was typed; agent messages and automatic
continuations do not count either. Missing or unverifiable activity keeps the gate closed.

The credit button stays visible in the Autonomy panel and opens the next seven
nightly ceilings, calculated by the backend using the same allowance rules as admission.
These are permitted ceilings, not a prediction of actual spending. None of these
controls starts the automatic dispatcher or controls native Orca bots and automations.
