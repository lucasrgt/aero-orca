# Rehearsal: try daily work in Orca, with Aero kept as the fallback

Roadmap Stage 4. The aim is to decide, with evidence, whether Orca can replace Aero for daily work.
Aero stays installed and keeps working the whole time. Nothing in this guide changes Aero's data.

## 1. Make the copy

```bash
orca aero inspect --profile "%APPDATA%\AeroFortress\constellation" --json   # read-only preview
orca aero import stage --source "%APPDATA%\AeroFortress\constellation" \
  --directory "%LOCALAPPDATA%\AeroOrcaRehearsals" --json
```

The stage command prints the new `aero-rehearsal-*` folder. Read `aero-migration-receipt.json`
there first: `skipped` and the `unmapped` coverage rows list what did not come over and why.
Details are in [profile-inspection.md](./profile-inspection.md).

## 2. Open Orca on the copy

Run a dev build of this fork on the rehearsal folder. It never touches an installed Orca or its
profile:

```bash
ORCA_DEV_USER_DATA_PATH=<rehearsal-folder> pnpm dev
```

Opening a stage changes it (adoption receipt, runtime files). `import apply` refuses such a stage, so for
the final switch stage fresh, or open a copy of the rehearsal folder instead of the stage itself.

On this first open, Orca adopts the staged chats and writes `aero-adoption-receipt.json`. Each
row there says `adopted`, or why a chat was not adopted.

## 3. Check before working

- Every registered Aero workspace is a project, at its original folder.
- Each project lists its adopted chats with their Aero titles. Opening one shows its history.
- Sending a message to an adopted chat resumes the provider conversation, with its own context.
  This is the real continuity check. Do it once with a Claude chat and once with a Codex chat.
- The Work tab shows the project's boards. Agents get the knowledge network and NYA.

## 4. Use it for a few days

Pick **one** real project and do your normal work there in Orca. Keep Aero for everything else.
Record each gap as a card on the migration board or as a line in the roadmap, with the date.
Gaps feed Stages 2 and 3.

Not migrated yet, so these stay in Aero: routines, specialists and personal MCP servers until the final `import apply` (it brings them as disabled automations, bots and MCP list entries, see [import-apply.md](./import-apply.md)), loops, Autopilot
and its personal state, approvals and decisions, budgets and pacing, Telegram, the Radar.
Chats outside the default Claude/Codex account homes and compressed transcripts are not adopted.

## Shared state you should know about

Projects are the original folders, so both apps work on the same files:

- Code, `.aerofortress` (knowledge, boards) and `.nya` are shared live. A change made in either app
  is visible in the other.
- An adopted chat and its Aero chat share one provider conversation. Continue a conversation in
  **one** app at a time. If both send to the same conversation, the provider history interleaves.

## Rollback

1. Close the dev Orca window.
2. Keep using Aero. Its data was never modified.
3. Optional: delete the `aero-rehearsal-*` folder. It holds only the copy, the adoption receipt and
   Orca's own state for the rehearsal.

Work committed in a project during the trial stays in that repo's history, as with any tool.
Messages sent in Orca to an adopted chat stay in that provider conversation, so Aero sees them when
it resumes the chat.

## Deciding the switch

Switch (Stage 4.3) only when all of these hold for the trial project:

- no blocking gap left open;
- the adopted chats resumed with their context, for both providers you use;
- the features you used daily in Aero exist in Orca or have a planned replacement you accept.

The final import is a fresh `stage` from the then-current Aero profile, built into your daily
profile by `import apply`. Aero stays installed as the fallback.

## Stage 4.3: the final switch

The packaged Aero Orca always uses `%APPDATA%\aero-orca`, so the stage cannot simply be opened as the
daily profile. `import apply` builds that profile from a stage. Details: [import-apply.md](./import-apply.md).

1. Close Aero Orca (and keep Aero's own data as it is; it is only read).
2. `orca aero import stage --source "%APPDATA%\AeroFortress\constellation" --directory <private parent>`
3. `orca aero import apply --stage <the aero-rehearsal-* folder> --dry-run`, read the plan, then run it
   again without `--dry-run`. It refuses a running app, a non-empty target and a stage that was ever
   opened by an app (stage again). Move an existing `%APPDATA%\aero-orca` aside first (rename it; it is
   not merged).
4. Open Aero Orca. The first open adopts the chats (`aero-adoption-receipt.json`).

Rollback: close Aero Orca and delete or rename `%APPDATA%\aero-orca`. Aero keeps working throughout.
