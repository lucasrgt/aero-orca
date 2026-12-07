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
- **Plans the personal MCP servers** (roadmap 3.4, below) and leaves the plan in the profile as
  `aero-mcp-plan.json`. Aero Orca adds them to its MCP servers list on its first open.
- **Plans routines and specialists** (roadmap 3.3, below) and leaves the plan in the profile as
  `aero-definitions-plan.json`. Aero Orca turns it into records on its first open.
- **Writes `aero-migration-apply-receipt.json`** into the profile: language, grants (applied and skipped with
  reasons), the MCP servers (imported or skipped, names only), the routines, loops and specialists found per
  repository (imported or skipped, with the reason),
  the rollback step, and what stays in AeroFortress.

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
digest, merge queue, approvals and night-window scheduler (not ported); run, decision, budget and credit
history and the SOUL.md snapshot (archival copies under `source-profile`); the weekly autonomy budget and stop
state (start fresh, set the budget in Orca before any Autopilot run); AeroFortress built-in skills (they rely
on AeroFortress tools; personal Claude skills in `~/.claude/skills` are already shared).

## Rollback

Close Aero Orca and delete or rename the profile folder.
