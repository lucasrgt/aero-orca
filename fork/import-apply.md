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
- **Writes `aero-migration-apply-receipt.json`** into the profile: language, grants (applied and skipped with
  reasons), the rollback step, and what stays in AeroFortress.

## Stays in AeroFortress for now

Telegram pairing and the GitHub token (never imported); the Autopilot dispatcher, suggest level, morning
digest, merge queue, approvals and night-window scheduler (not ported); run, decision, budget and credit
history and the SOUL.md snapshot (archival copies under `source-profile`); the weekly autonomy budget and stop
state (start fresh, set the budget in Orca before any Autopilot run); AeroFortress built-in skills (they rely
on AeroFortress tools; personal Claude skills in `~/.claude/skills` are already shared).

## Rollback

Close Aero Orca and delete or rename the profile folder.
