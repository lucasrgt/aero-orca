# Import apply: build the daily Aero Orca profile from a stage

`orca aero import apply --stage <aero-rehearsal-folder> [--profile <dir>] [--dry-run]` is the last step of
the migration (roadmap 3.x-A, rehearsal Stage 4.3). `import stage` makes the copy; `import apply` turns it
into the profile the packaged Aero Orca opens. Run it locally with Aero Orca closed.

`--profile` defaults to the Aero Orca user data folder (`%APPDATA%\aero-orca`). `--dry-run` prints the plan
(the same JSON as a real run) and writes nothing; it applies the same refusals.

## What it does

- **Refuses** a running Aero Orca on the target profile (runtime metadata, as `orca status` reads it), a
  target that is not absent or empty (there is no merge mode), any target that overlaps upstream Orca's
  profile (`%APPDATA%\orca` or `orca-dev`, by real path, so subfolders and links count), and a target inside
  the stage. It also refuses a stage that an app already opened (adoption receipt, runtime metadata or a
  running process): that copy is no longer the staged one, so stage again. The stage is never changed.
- **Builds the profile** by copying the stage next to the target and renaming it into place, so a failure
  never leaves a half profile. Then, inside the copy:
  - `settings.uiLanguage` from `ui-language.json` (`pt-BR` becomes `pt`; unknown tags keep the default);
  - autonomy grants from `autopilot.json` `repos` (keyed by workspace id), written through the autonomy store
    with a history entry noting the import. Orca looks a grant up by the workspace folder, so each grant is
    keyed by that folder, not the git top level. When several workspaces share a folder, a missing or `off`
    entry on any of them wins, else the lowest level does. Unknown ids and levels are skipped and listed.
- **Carries the personal autonomy settings** (below): the budgets are written through the same autonomy store, and
  `autonomySettings` in the dry run and the receipt lists every `autopilot.json` setting as carried, converted or
  skipped, with the reason.
- **Plans the personal MCP servers** (roadmap 3.4, below) and leaves the plan in the profile as
  `aero-mcp-plan.json`. Aero Orca adds them to its MCP servers list on its first open.
- **Plans routines and specialists** (roadmap 3.3, below) and leaves the plan in the profile as
  `aero-definitions-plan.json`. Aero Orca turns it into records on its first open.
- **Writes `aero-migration-apply-receipt.json`** into the profile: language, grants (applied and skipped with
  reasons), the autonomy settings (carried, converted, skipped with reasons), the MCP servers (imported or skipped, names only), the routines, loops and specialists found per
  repository (imported or skipped, with the reason),
  the rollback step, and what stays in AeroFortress.

## Personal autonomy settings

`import stage` copies the personal files `autopilot.json` and `quota-alerts.json` into `source-profile`. Nothing with a
credential is copied: `telegram.json` (bot token and chat), `github_token.json`, `api.json` and the runtime state
(`credit-state.json`, `approvals/`, run, digest and ledger files) stay out of the stage, and the receipt lists
`telegram.json` as "not imported (no equivalent)". `apply` reads the staged files and writes through Orca's own
autonomy store, so Orca's validation and history entries apply.

AeroFortress reads the whole `autopilot.json` at once (serde, with defaults only for missing fields). A wrong type or a
`null` anywhere, a float where it has an integer, `repos` that is not a map of strings, a list that is not strings, or a
`credit` that is not an object, makes AeroFortress ignore the file and use its defaults. The import checks the same
shape and does the same: **no grants, and the budgets from the defaults (reserve 40, margin 1, so 59%)**, and the receipt
says that AeroFortress itself would ignore the file and where. Unknown keys are fine, as in AeroFortress. A stage
with no `autopilot.json` at all imports nothing.

Rules: a value of the right type but outside AeroFortress's range (reserve 0 to 95, margin 0 to 10) is skipped, never
clamped as AeroFortress does, and skips both budgets; a grant is never higher than in AeroFortress. `enabled` is
AeroFortress's unattended master switch: Orca has only user-started runs, which AeroFortress allowed with the switch off
too, so **the budgets are carried whatever `enabled` says**. The grants and the budget are what let Orca start a run;
nothing in Orca runs unattended.

| AeroFortress (`autopilot.json`)                                                                   | Orca                                                                                                                                | Kind          | Notes                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repos` (grant per workspace id)                                                                  | Autonomy grant per workspace folder                                                                                                 | exact         | As before; lowest level wins when workspaces share a folder, `off` stays off.                                                                                           |
| `approval_repos`                                                                                  | Grant of that repository                                                                                                            | converted     | Orca has no per-repository approval switch: the grant is capped at `pr` (a human merges).                                                                               |
| `credit.reserve_pct`, `credit.margin_pct` (missing: 40 and 1, as AeroFortress)                    | Weekly budget = `100 - reserve - margin` (floor 0)                                                                                  | converted     | Carried whether or not `enabled` was `true`. An invalid value skips both budgets.                                                                                       |
| the same two                                                                                      | Free-window budget = the same ceiling                                                                                               | converted     | AeroFortress let a free window reach 100 minus the margin; the import keeps the reserve there too, a deliberate tightening. 100% is Orca's default and is not written.  |
| `enabled` (master switch)                                                                         | none                                                                                                                                | no equivalent | Orca has no unattended dispatcher; it runs only cards you start. A value that is not `true` counts as off, and it changes nothing that is carried.                      |
| `night_window`, `idle_minutes`, `session_max_pct`, `max_run_minutes`                              | none                                                                                                                                | no equivalent | Orca sets the run limit per run and stops only on an exhausted session quota.                                                                                           |
| `credit.weekday_pace_pct`, `night_start`, `morning_end`, `free_window`, `ask_first`               | none (Orca's windows are fixed: nights 22:00 to 08:00, 20 points per weekday, free window Friday 17:00 to Sunday 04:00, always ask) | no equivalent | The receipt reason names Orca's fixed value and shows yours, so you can compare. Orca is the stricter one where its night starts later or its free window ends earlier. |
| `digest_enabled`, `digest_time`, `issue_repos`, `priority`                                        | none                                                                                                                                | no equivalent | Digest, issue filing and repository order are not ported. List contents are never echoed.                                                                               |
| keys AeroFortress does not read (`credit.free_ceiling_pct`, `staircase`, `limit_override`, typos) | none                                                                                                                                | skipped       | Nothing to carry.                                                                                                                                                       |
| `quota-alerts.json`                                                                               | none                                                                                                                                | no equivalent | Orca has no quota alert thresholds.                                                                                                                                     |
| `telegram.json`                                                                                   | none                                                                                                                                | not imported  | No equivalent; never copied into the stage.                                                                                                                             |

The stop state and the temporary cap start fresh. Owner activity is not imported either: Orca waits for your own
message in the new quota week, as it always does.

## Routines and specialists

Every repository keeps its own definitions: a routine of a child repository becomes an automation of that
repository, never of the aggregate. `orca aero inspect --profile <source>` and the stage receipt
(`definitions`) list, per repository, what is found and what would be skipped, so a dry run shows it all.

| Aero                                                                                                                | Orca                                                                                                                                                          | Notes                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Routine (`.aerofortress/routines/<name>.md`)                                                                        | Automation named `<name>`, **disabled**, in the routine's project, running in its existing checkout, provider Claude (Codex for a `gpt-*` or `*codex*` model) | The prompt is the routine body, plus a `Context slugs: ...` line when it has `slugs`. `model` becomes `--model <id>` when Orca accepts it, else the default model is used and the receipt says so. A model of another provider (Gemini, Kimi, Copilot...) is skipped: "provider not supported in Orca yet". |
| `schedule: daily HH:MM`, `weekly <day> HH:MM` (the day is any word starting with a day name, for example `segunda`) | RRULE in the computer's time zone                                                                                                                             |                                                                                                                                                                                                                                                                                                             |
| `schedule: every 30m`, `every 3h`, `every 1d`                                                                       | Cron `*/30 * * * *`, `0 */3 * * *`, daily at 00:00                                                                                                            | Orca fires on the clock from midnight; Aero counts from the last run. Intervals that do not divide an hour or a day evenly (`every 7m`, `every 5h`, `every 2d`) are skipped with that reason.                                                                                                               |
| Specialist (`.aerofortress/agents/<name>.md`)                                                                       | Bot `<project>/<name>` (64 characters at most), Claude (Codex for a `gpt-*` or `*codex*` model), project label = the repository                               | SOUL.md is the persona text, MEMORY.md starts empty, the specialist's `model` is the bot's model, the runtime history stays in AeroFortress. The `slugs` are dropped and the receipt notes it.                                                                                                              |

Not imported, always reported with the reason: routines with `loops` (loops are not ported, roadmap 2.10),
routines with no schedule (manual-only has no automation equivalent), routines with a schedule Orca cannot
express, every loop, and everything in a confidential store (a workspace with an external `store`, for
example Clickfy): those are listed in the receipt and never written into Orca. A routine's `skills` and
`agents` frontmatter is not mapped and is noted. Two workspaces on one folder carry the definitions once.

Aero Orca creates them **on its first open**, through its own automation store and bot controller (the
`apply` command cannot, because the command line must not load the app). The result is in
`aero-definitions-receipt.json`: created (with the Orca id), already there, skipped, or failed with the
reason; `created` is written only once the automation is on disk. A failure is retried on the next open,
three attempts in total, and what an earlier attempt created is never made again, even if you deleted it.
Bots are skipped, and retried, while bots are turned off on the host. Nothing runs: every automation is
disabled, so **enable the automations you want in Orca** (Automations page). Check the model and schedule
of each one first. Enabling an automation can run its most recent missed occurrence at once (Orca runs
the latest occurrence it missed within its 720-minute grace window, upstream behaviour), so enable one
when you want it to run, and not before.

## Personal MCP servers

`constellation/mcp-servers.json` (`{servers, overrides}`) is staged with the other personal files. `apply` plans it
(`aero-mcp-plan.json`) and Aero Orca writes it on its first open, through Orca's own host list writer (the command line
cannot load that writer), into `<profile>/mcp-servers/.orca/bot-tools.json`, the list Settings > MCP servers
edits. The result is `aero-mcp-receipt.json` (added, already there, or failed, names only); a failure is retried on the
next open, three attempts in all, a server the list already has under that name is left as it is, and the plan is
removed once adopted, so a server you delete later is never brought back. Every agent Orca launches in a workspace where a server is on gets it (native chat and terminals, Claude and
Codex alike); AeroFortress only injected them into its own sessions. Servers in `~/.claude.json` and `~/.codex` are
not touched: they keep working beside this list, and a server of the same name there wins.

| Aero                                    | Orca                                             | Notes                                                                                                                                                                                                                                     |
| --------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server `{name, command, args, env}`     | Command server with the same fields              | Skipped with the reason: a name Orca refuses (it must start with a letter or digit, at most 64 characters: letters, digits, `-` and `_`), a duplicate name, `knowledge` (Aero Orca has its own) and any definition Orca's schema rejects. |
| `enabled: true`                         | On in every workspace, ones added later included |                                                                                                                                                                                                                                           |
| `enabled: false`                        | Present, on in no workspace                      | Turn it on per workspace in Settings > MCP servers.                                                                                                                                                                                       |
| `overrides[workspace][server]` on / off | The project's own on / off choice                | Per imported project. A project several Aero workspaces share is on only when all of them agree. An override for a workspace that is not an imported project, or naming no imported server, is skipped and listed.                        |

The `env` values are copied as they are (it is your own machine's configuration; the plan and then the list file hold
them, written owner-only). They are never printed: the receipt and the dry run list, per server, the executable's file name,
the number of arguments, the environment variable names and where it is on, nothing else. Where values remain: the host list itself
(owner-only), the plan until the first open, and the stage folder you made with `import stage` (its
`source-profile/mcp-servers.json` is a verbatim copy; treat that folder as private, and delete it when done). The
profile's own `source-profile/mcp-servers.json` keeps the environment names with every value replaced by
`(not copied)`; arguments are kept as they are, so a token passed as an argument is in the plan and the list too.
A stage made before this file was staged has none to import: the receipt says so, and staging again fixes it.

Upstream turned MCP servers on after this fork's last sync, so the fork switches them on itself, see
[local-updates.md](./local-updates.md#mcp-servers-switch). A chat already open picks the list up on its next turn;
a terminal agent keeps the servers it started with.

## Confidential stores: what never names the store path

A workspace with an external `store` is read and written in place, and Aero Orca reports it under the
`.aerofortress/...` spelling: board paths, item paths, issues, errors and run reasons never carry the real
folder. One exception is deliberate and the same as in AeroFortress: a card's `attachments[].abs` in the
`kanban_board` tool output is the absolute path of the attachment file, because the agent has to open it.
That result goes to the agent working on the project, not to a log, an issue or the UI; keep it that way.

## Stays in AeroFortress for now

Telegram pairing and the GitHub token (never imported); the Autopilot dispatcher, suggest level, morning
digest, merge queue, approvals and night-window scheduler (not ported, see the autonomy table above); run,
decision, budget and credit history and the SOUL.md snapshot (archival copies under `source-profile`); the stop
state (starts fresh); the weekly and free-window budgets are carried from the credit reserve; AeroFortress built-in skills (they rely
on AeroFortress tools; personal Claude skills in `~/.claude/skills` are already shared).

## Rollback

Close Aero Orca and delete or rename the profile folder.
