# Personal profile inspection

Run `orca aero inspect --profile <constellation-directory> --json` locally before planning a personal-data import. It works without a running Orca app and performs no writes. `--profile` cannot be combined with `--path` or remote execution flags.

The report inventories every top-level personal artifact, validates workspace identities, and checks session metadata plus the associated event sidecar. It does not output message bodies, credential contents, workspace roots or provider IDs. Keep reports private: file names and workspace/session identities still describe personal activity.

`candidate` means that a recognized provider has an established identity and a registered workspace. It does **not** prove the provider can resume the conversation. Codex records whose provider ID is the UI ID require recovery. Unknown providers and unregistered workspaces are blockers. Every session has `verified: false` until a separate continuation check exists.

Sidecar counts include patch records. Reconstruction keeps legacy events first, appends sidecar events, and applies a patch to the last matching event identity, matching Aero's reader. The report includes reconstructed event counts without emitting message bodies. Malformed records, orphan patches and skipped oversized files remain explicit. Linked session directories and files are not followed. Reads are bounded to 4 MB using the existing guarded artifact reader.

This command is an inspection milestone, not the completed importer. `writes` is zero, every artifact has `imported: false`, and `readyForCutover` is false. Unknown personal state remains explicitly unmapped. Native Orca persistence mapping, rendered transcript validation, project-data coverage, a staged isolated import, rollback and real provider continuation remain required.

Prefer a copy taken with Aero closed for rehearsal. A live-source inspection cannot guarantee that the workspace registry, session metadata and sidecars represent the same instant. Never overwrite the installed Orca profile or the original Aero data while resolving coverage gaps.

## Stage an isolated rehearsal

Run `orca aero import stage --source <constellation-directory> --directory <existing-private-parent> --json`. It creates a new `aero-rehearsal-*` folder, never replaces an existing profile, and refuses destinations overlapping the source profile, project roots or external stores. It preserves bounded text snapshots of active, archived and backup sessions, SOUL and language, plus project migration metadata. Each preserved file has a SHA-256 digest in `aero-migration-receipt.json`; skipped and unmapped data remain explicit. Credentials and automation are not activated. Confidential external stores stay in `private-stores`, outside project mirrors.

The snapshot is bounded to 10,000 files, 1 GB overall and 4 MB per file. Files are processed individually, not all retained in memory. A changed workspace registry stops the copy; other source files may represent different instants while Aero is running. Failed staging retains an incomplete folder with `MIGRATION_FAILED.txt`; do not launch it.

The generated `orca-data.json` contains a native project catalog. Project mirrors contain metadata only, not a working source-code checkout. The staged session snapshots are not automatically native Orca conversations. Do not treat staging as a completed migration or start normal project work in these mirrors.

The internal `validateAeroImportHistory` service validates preserved session identities through Orca's native Claude/Codex transcript readers. It is not exposed as a CLI command yet: the native reader belongs to the desktop host. It reads environment-selected/default account homes and never starts a provider turn. A missing result means no match in those searched homes; other accounts and compressed history remain unsearched. Native transcript validation, native journal persistence and successful provider continuation are distinct checks.
