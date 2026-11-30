# Autopilot verification

The first Autopilot slice verifies a candidate before a runner or dispatcher can deliver it.
It does not start an agent, push, open a pull request, update a board, merge or deploy.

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
WSL/SSH execution, the headless runner, durable run records, approvals, dispatcher and publication
remain pending. This command alone does not complete roadmap item 2.4.
