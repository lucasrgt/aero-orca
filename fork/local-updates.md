# Local updates: Aero Orca builds itself from the fork

Aero Orca does not use upstream's release feed. It checks the fork's `main` branch, builds the new
commit on the same machine, and swaps it in on restart. One channel (Stable = `main`), Windows only
for now. Other platforms show "Local updates are Windows-only for now." and keep the upstream updater
disabled anyway.

## Side by side with upstream Orca

A packaged fork build has its own identity, so it installs and runs next to an installed upstream Orca
without touching it.

|                 | Upstream Orca                  | Aero Orca                           |
| --------------- | ------------------------------ | ----------------------------------- |
| App id / AUMID  | `com.stablyai.orca`            | `com.lucasrgt.aero-orca`            |
| Executable      | `Orca.exe`                     | `Orca.exe` (see below)              |
| Install dir     | `%LOCALAPPDATA%\Programs\orca` | `%LOCALAPPDATA%\Programs\aero-orca` |
| User data       | `%APPDATA%\orca`               | `%APPDATA%\aero-orca`               |
| Update work dir | n/a                            | `%LOCALAPPDATA%\aero-orca-update`   |
| Start menu      | `Orca`                         | `Aero Orca`                         |

The user-data seam is `configureDevUserDataPath` (`src/main/startup/configure-process.ts`): a packaged
build sets `aero-orca` unless an explicit `--user-data-dir` was given. Everything keyed on user data
follows: the single-instance lock, the Windows daemon host mirror (keyed by a hash of user data), agent
hook endpoints, safeStorage. The identity constants live in
`src/shared/aero/updates/aero-update-identity.ts`; `config/electron-builder.aero.cjs` and
`config/scripts/aero/aero-update-options.mjs` repeat them and a unit test pins the three together.

The executable keeps the name `Orca.exe` on purpose: the bundled CLI launcher (`resources\bin\orca.exe`, used by
terminals, agents and `orca aero mcp|hook`) only looks for `Orca.exe` next to its resources. The fork's identity is
the app id, AUMID, profile, install folder and the Start menu shortcut name instead. Because both apps run an
`Orca.exe`, anything that matches by image name alone cannot tell them apart; the update helper waits on a PID,
never a name.

### Collisions that remain

- **`orca://` links**: the fork never registers the scheme (`registerOrcaProtocolClient` is called with
  `desktopLaunch: false`), so links keep opening upstream Orca. Aero Orca cannot receive them.
- **`orca` shell command**: installing the CLI from Settings puts `resources\bin` of the running app on the
  user PATH. If both apps do that, whichever was installed last wins `orca` on PATH. Install it from only one.
- **The CLI's profile**: the CLI defaulted to `%APPDATA%\orca`, so from an Aero install it could talk to
  upstream's runtime or launch the app on upstream's profile. `getPlatformUserDataPath` now asks
  `src/cli/aero/aero-cli-profile.ts`, which recognises an Aero install by `resources\aero-update` next to the
  executable and answers `aero-orca`. The CLI entry makes that check first thing and records it in a
  process-wide flag (`globalThis[Symbol.for('aero.profile')]`), so the separately bundled `out/main/**` modules
  the CLI loads (`codex-home-paths.ts`) agree with it; the app sets the same flag at startup. An explicit
  `--user-data-dir` naming upstream's `%APPDATA%\orca` is redirected to `%APPDATA%\aero-orca`
  (`applyAeroPackagedUserData`); any other explicit profile is honoured.
- **Uninstalling upstream Orca**: its uninstaller (`orca-installer-hooks.nsh`) runs `taskkill /F /IM Orca.exe`
  and kills `orca-terminal-daemon.exe`, and the daemon root `%LOCALAPPDATA%\Orca` is shared. Because Aero Orca
  also runs as `Orca.exe`, that kills a running Aero Orca and its terminals. Close Aero Orca before uninstalling
  upstream.
- **`~/.orca/agent-hooks`**: managed hook scripts and the agent CLI configs they are wired into
  (`~/.claude`, `~/.codex`, ...) are shared by both apps, as they already are between upstream and `pnpm dev`.
  Their endpoints live under each app's own user data, so each app only talks to its own runtime.
- **Remote server updates** (Settings > remote hosts) call the stock updater, which is switched off in the
  fork, so they report an error instead of fetching upstream binaries.

## How an update happens

1. **Check.** `git ls-remote https://github.com/lucasrgt/aero-orca.git refs/heads/main` against the running
   build's commit (`ORCA_BUILD_COMMIT`). It runs about two minutes after launch, every 6 hours, and from
   **Check now** or the app menu. The remote is hardcoded; nothing reads an upstream URL. Development
   runs (`pnpm dev`) show "development build" and do nothing.
2. **Build.** **Build now** (or automatically, when "automatic updates" is on) starts
   `config/scripts/aero/aero-local-update.mjs` detached at low priority. It keeps its own checkout at
   `%LOCALAPPDATA%\aero-orca-update\src` (shallow clone, then fetch and hard reset to `main`), runs
   `pnpm install --frozen-lockfile` there (its own `node_modules`) and the same in `mobile/` (an independent
   workspace with its own lockfile, needed by the build), then `pnpm run build:aero`
   (`build:desktop:assets`, `build:native`, `electron-builder --dir` with `config/electron-builder.aero.cjs`).
   Output: `build.log`, `build-status.json`, and a single `build.lock` so only one build runs.
3. **Validate (fail closed).** The tree is rejected unless `Orca.exe` exists, the bundled CLI launcher runs
   (`resources\bin\orca.exe --version` must print the build's version, which proves it finds the app and its
   CLI), `app.asar` lists
   `out/renderer/index.html` and a JS bundle under `out/renderer/assets`, any unpacked renderer assets hold a
   non-empty bundle, no `app-update.yml` names `stablyai`, and the main bundle carries the target commit.
4. **Stage.** The tree moves to `staged-<sha>` through a `.partial` name and `staged.json`
   (`{sha, version, builtAt}`) is written. One staged build is kept.
5. **Apply.** The UI offers **Restart to apply**. It only swaps an install folder that is the default one or
   carries the `.aero-install` marker written by `pnpm aero:install` (the helper copies the marker into each new
   tree); any other folder is refused. The app writes `apply.cmd` to a temp folder and starts it hidden, not
   detached (the helper outlives the app on its own), with every path in `AERO_*` environment variables: a
   console-less batch file has no code page, so non-ASCII paths such as `C:\Users\João` would be garbled if
   written into it. Console tools are called by full path under `%SystemRoot%\System32`. The app then flushes
   settings and quits. The helper waits for the app process, then renames the install dir to
   `aero-orca.prev` (an older `.prev` is deleted first; a directory with a running image cannot be renamed, so
   a failed rename is retried until every process under it has exited), moves `staged-<sha>` into place and
   relaunches. If the new tree is not in place, it moves `.prev` back (retrying like the first move; a rollback
   that still fails is reported as `rollback failed`) and relaunches the old build. The helper deletes its own
   temp folder. The result is written to `apply-result.txt` and a failure is shown in Settings on the next
   start; `apply.log` has the details. The helper is a `.cmd` file, so no PowerShell execution policy is
   involved.

The staged tree must be on the same drive as the install dir (a rename, never a copy); the helper refuses
otherwise.

## First install

```powershell
pnpm aero:install
```

This runs the same script with `--install`: build, validate, stage, then move the tree to
`%LOCALAPPDATA%\Programs\aero-orca`, write the `.aero-install` marker and create the Start menu shortcut
"Aero Orca". The running app refreshes that shortcut itself (`shell.writeShortcutLink` with the Aero AUMID, only
when it is missing or wrong), because the bootstrap's WScript shortcut cannot carry an AUMID and Windows drops
toasts without one. Flags: `--install-dir`,
`--work-dir`, `--no-shortcut`, `--shortcut-path`. Close a running Aero Orca first; upstream Orca is not
touched. Prerequisites on PATH: `git`, `node`, `pnpm` (or `corepack`), a Rust toolchain, and what the native
modules need to build on Windows.

## Rollback

Close Aero Orca, then rename `%LOCALAPPDATA%\Programs\aero-orca` to anything else and
`aero-orca.prev` to `aero-orca`. Only one previous build is kept.

## MCP servers switch

Upstream shipped MCP servers (Settings > MCP servers, the host list every agent session reads) in #48972 and removed
its `ORCA_MCP_SERVERS` switch; this fork predates that sync, where the feature is still off unless the variable is `1`.
So every run of the fork (a packaged Aero Orca and `pnpm dev`) sets it itself at startup
(`src/main/aero/aero-mcp-servers-switch.ts`, one call in `main-process-preflight.ts`). `ORCA_MCP_SERVERS=0` keeps
it off, and upstream e2e runs are left alone. The variable is set in the app's own environment, so terminals and
agents started from Aero Orca inherit `ORCA_MCP_SERVERS=1`: an upstream e2e or dev run started from such a terminal
has MCP servers on too (set it to `0` there to avoid that). There is no change to the terminal environment. The
upstream sync that brings #48972 makes the module dead: delete it and its call then.

## Upstream touch points

Kept small so upstream syncs stay cheap; resolve conflicts by re-applying these:

- `src/main/updater/updater-service.ts`: entry points route to the Aero updater; the class is
  `AeroGuardedUpdater`, which switches electron-updater off (`setFeedURL`, check, download and install throw).
- `src/main/startup/configure-process.ts`, `profile-startup/dev-instance-identity.ts`, `src/main/index.ts`:
  user data, app user model id, no `orca://` registration.
- `src/main/ipc/register-core-handlers/register-core-handlers.ts`, `src/preload/*`: the `aeroUpdates` channel.
- `GeneralPane.tsx`: imports the Aero About section instead of the upstream one; `AutomaticUpdatesSetting.tsx`
  takes an optional description.
- `src/cli/runtime/profile/metadata.ts` and `src/main/codex/configuration/homes/codex-home-paths.ts`: the
  profile folder name comes from the Aero helpers instead of the literal `orca`.
- `package.json`: `build:aero`, `aero:install`.
- `src/main/startup/main-process-preflight.ts`: one call, `applyAeroMcpServersSwitch`, until the sync that carries
  upstream #48972 (see [MCP servers switch](#mcp-servers-switch)).
- `src/main/startup/main-window/main-window-core-services.ts`: one call, `startAeroMcpAdoption(runtime)`, next to the
  routines and specialists adoption (it stays: it adopts the servers of an `import apply` profile).
