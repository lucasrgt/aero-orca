# Personal profile inspection

For the end-to-end trial (copy, open, check, use, roll back), follow [rehearsal.md](./rehearsal.md).

Run `orca aero inspect --profile <constellation-directory> --json` locally before planning a personal-data import. It works without a running Orca app and performs no writes. `--profile` cannot be combined with `--path` or remote execution flags.

The report lists, per workspace, the routines, loops and specialists it finds and whether an import would carry them (`definitions`: names and skip reasons only, see [import-apply.md](./import-apply.md)). It inventories every top-level personal artifact, validates workspace identities, and checks session metadata plus the associated event sidecar. It does not output message bodies, credential contents, workspace roots or provider IDs. Keep reports private: file names and workspace/session identities still describe personal activity.

`candidate` means that a recognized provider has an established identity and a registered workspace. It does **not** prove the provider can resume the conversation. Codex records whose provider ID is the UI ID require recovery. Unknown providers and unregistered workspaces are blockers. Every session has `verified: false` until a separate continuation check exists.

Sidecar counts include patch records. Reconstruction keeps legacy events first, appends sidecar events, and applies a patch to the last matching event identity, matching Aero's reader. The report includes reconstructed event counts without emitting message bodies. Malformed records, orphan patches and skipped oversized files remain explicit. Linked session directories and files are not followed. Reads are bounded to 4 MB using the existing guarded artifact reader.

This command is an inspection milestone, not the completed importer. `writes` is zero, every artifact has `imported: false`, and `readyForCutover` is false. Unknown personal state remains explicitly unmapped. Native Orca persistence mapping, rendered transcript validation, project-data coverage, a staged isolated import, rollback and real provider continuation remain required.

Prefer a copy taken with Aero closed for rehearsal. A live-source inspection cannot guarantee that the workspace registry, session metadata and sidecars represent the same instant. Never overwrite the installed Orca profile or the original Aero data while resolving coverage gaps.

## Stage an isolated rehearsal

Run `orca aero import stage --source <constellation-directory> --directory <existing-private-parent> --json`. It creates a new `aero-rehearsal-*` folder, never replaces an existing profile, and refuses destinations overlapping the source profile, project roots or external stores. It preserves bounded text snapshots of active, archived and backup sessions, SOUL, language and the Autopilot settings file (which feeds [`import apply`](./import-apply.md)), plus project migration metadata. Each preserved file has a SHA-256 digest in `aero-migration-receipt.json`; skipped and unmapped data remain explicit. Credentials and automation are not activated. Confidential external stores stay in `private-stores`, outside project mirrors.

The snapshot is bounded to 10,000 files, 1 GB overall and 4 MB per file. Files are processed individually, not all retained in memory. A changed workspace registry stops the copy; other source files may represent different instants while Aero is running. Failed staging retains an incomplete folder with `MIGRATION_FAILED.txt`; do not launch it.

The generated `orca-data.json` registers each available workspace as a native project at its **original folder**: Orca adopts a provider conversation only in a project whose path is the folder the conversation ran in, and Claude finds a session by that folder. Opening a project does not change it, but work done in a resumed chat does, exactly as in daily use. `projects/<id>` keeps a preserved copy of each workspace's `.aerofortress` and `.nya` metadata only.

## Adopt the chats (first open of the rehearsal profile)

Launch a dev build on the rehearsal folder: `ORCA_DEV_USER_DATA_PATH=<rehearsal-folder> pnpm dev`. When Orca opens the chat store of a profile that holds `aero-migration-receipt.json`, it adopts the staged chats before any reader sees the store, then writes `aero-adoption-receipt.json`. The receipt makes later opens a no-op; without it (a crash mid-run) the next open replays the same records, because session and operation IDs derive from the provider conversation.

Each chat whose provider transcript Orca's own Claude/Codex reader accepts becomes a **released** native record: title, project, account home and provider handle are kept, its history is written as a `legacy_import` epoch, and no process, owner or lease is created. The first time you open it, Orca resumes the provider conversation through its normal path. A journal that already holds rows is never replaced. Transcripts are searched in the environment-selected or default account homes only (uncompressed JSONL); chats from other accounts, compressed history, unknown providers or unregistered workspaces stay preserved in `source-profile` but are not adopted. The receipt lists every outcome.

Observed on 2026-11-29 with the real profile: 49 chats adopted, 27,121 history items, 0 failures, 24.6 s; every record released. A `claude --resume <id> --fork-session` from the adopted record's folder answered with the conversation's own context, so the provider side continues; the original transcript was not modified. Codex continuation and the rendered UI still need checking during the rehearsal.
