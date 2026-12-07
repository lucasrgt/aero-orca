import { app } from 'electron'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess, spawnProcess } from '@orca/process-host'
import { resolveExecutableCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import {
  AERO_EXECUTABLE_NAME,
  AERO_FORK_BRANCH,
  AERO_INSTALL_MARKER_NAME,
  AERO_FORK_REMOTE_URL,
  AERO_UPDATE_CHECK_INTERVAL_MS,
  AERO_UPDATE_STARTUP_DELAY_MS
} from '../../../shared/aero/updates/aero-update-identity'
import type { AeroUpdateStatus } from '../../../shared/aero/updates/aero-update-status'
import {
  backgroundCheckDelay,
  deriveAeroUpdateStatus,
  parseRemoteHead
} from './aero-update-decision'
import {
  AERO_HELPER_FILE_NAME,
  buildAeroSwapEnvironment,
  buildAeroSwapLaunch,
  buildAeroSwapScript
} from './aero-update-swap-script'
import {
  checkAeroInstallFolder,
  consumeApplyResult,
  isBuildActive,
  readBuildRecord,
  readStagedRecord,
  resolveAeroUpdatePaths
} from './aero-update-store'

const APPLY_WAIT_SECONDS = 120
const BUILD_LAUNCH_GRACE_MS = 10_000
const CHECK_TIMEOUT_MS = 30_000

export type AeroUpdaterOptions = {
  getAutomaticUpdates?: () => boolean
  onBeforeQuit?: () => void | Promise<void>
}

function runningBuildCommit(): string {
  return typeof ORCA_BUILD_COMMIT === 'string' ? ORCA_BUILD_COMMIT : ''
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

class AeroUpdater {
  private options: AeroUpdaterOptions = {}
  private started = false
  private timer: NodeJS.Timeout | null = null
  private lastCheckedAt: number | null = null
  private remoteCommit: string | null = null
  private checking = false
  private applying = false
  private checkFailure: string | null = null
  private applyFailure: string | null = null
  private buildLaunchedAt = 0

  private readonly paths = resolveAeroUpdatePaths(
    process.env,
    process.execPath,
    process.resourcesPath ?? ''
  )

  private supported(): boolean {
    return app.isPackaged && process.platform === 'win32' && this.paths.workDir !== ''
  }

  isApplying(): boolean {
    return this.applying
  }

  async status(): Promise<AeroUpdateStatus> {
    const { workDir } = this.paths
    const [staged, build, lockHeld] = this.supported()
      ? await Promise.all([
          readStagedRecord(workDir),
          readBuildRecord(workDir),
          isBuildActive(workDir)
        ])
      : [null, null, false]
    // Between spawning the script and its first status write, show the build as running.
    const waitingForScript =
      Date.now() - this.buildLaunchedAt < BUILD_LAUNCH_GRACE_MS &&
      !(build && build.startedAt >= this.buildLaunchedAt)
    return deriveAeroUpdateStatus({
      packaged: app.isPackaged,
      platform: process.platform,
      runningVersion: app.getVersion(),
      runningCommit: runningBuildCommit(),
      lastCheckedAt: this.lastCheckedAt,
      remoteCommit: this.remoteCommit,
      checking: this.checking,
      applying: this.applying,
      checkFailure: this.checkFailure,
      applyFailure: this.applyFailure,
      staged,
      build: waitingForScript ? { state: 'building', startedAt: this.buildLaunchedAt } : build,
      buildActive: lockHeld || waitingForScript,
      buildLogPath: workDir ? join(workDir, 'build.log') : null
    })
  }

  /** Dev runs and non-Windows builds start nothing; the status says why. */
  start(options: AeroUpdaterOptions): void {
    this.options = options
    if (this.started || !this.supported()) {
      return
    }
    this.started = true
    void consumeApplyResult(join(this.paths.workDir, 'apply-result.txt')).then((failure) => {
      this.applyFailure = failure
    })
    this.scheduleBackgroundCheck()
  }

  private scheduleBackgroundCheck(): void {
    const delay = backgroundCheckDelay(
      this.lastCheckedAt,
      Date.now(),
      AERO_UPDATE_CHECK_INTERVAL_MS,
      AERO_UPDATE_STARTUP_DELAY_MS
    )
    this.timer = setTimeout(() => {
      void this.check({ background: true }).finally(() => this.scheduleBackgroundCheck())
    }, delay)
    this.timer.unref()
  }

  async check(options: { background?: boolean } = {}): Promise<AeroUpdateStatus> {
    if (!this.supported() || this.checking) {
      return this.status()
    }
    this.checking = true
    this.checkFailure = null
    try {
      this.remoteCommit = await this.readRemoteCommit()
      this.lastCheckedAt = Date.now()
      if (options.background && this.options.getAutomaticUpdates?.() === true) {
        await this.buildIfNeeded()
      }
    } catch (error) {
      this.checkFailure = message(error)
    } finally {
      this.checking = false
    }
    return this.status()
  }

  private async readRemoteCommit(): Promise<string> {
    const git = await resolveExecutableCommandAsync('git')
    if (!git) {
      throw new Error('git was not found on PATH')
    }
    const ref = `refs/heads/${AERO_FORK_BRANCH}`
    const result = await runProcess({
      program: git,
      args: ['ls-remote', AERO_FORK_REMOTE_URL, ref],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      timeoutMs: CHECK_TIMEOUT_MS
    })
    const sha = result.code === 0 ? parseRemoteHead(result.stdout, ref) : null
    if (!sha) {
      throw new Error(`git ls-remote failed: ${result.stderr.trim() || `exit ${result.code}`}`)
    }
    return sha
  }

  private async buildIfNeeded(): Promise<void> {
    const staged = await readStagedRecord(this.paths.workDir)
    if (
      this.remoteCommit &&
      this.remoteCommit !== runningBuildCommit() &&
      staged?.sha !== this.remoteCommit
    ) {
      await this.build()
    }
  }

  async build(): Promise<AeroUpdateStatus> {
    if (!this.supported() || (await isBuildActive(this.paths.workDir))) {
      return this.status()
    }
    const node = await resolveExecutableCommandAsync('node')
    const env = node ? process.env : { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    try {
      const child = spawnProcess({
        program: node ?? process.execPath,
        args: [this.paths.scriptPath, '--work-dir', this.paths.workDir],
        env,
        detached: true,
        stdio: 'ignore'
      })
      child.once('error', (error) => {
        this.buildLaunchedAt = 0
        this.checkFailure = `Could not start the build: ${error.message}`
      })
      child.unref()
      this.buildLaunchedAt = Date.now()
      this.checkFailure = null
    } catch (error) {
      this.checkFailure = `Could not start the build: ${message(error)}`
    }
    return this.status()
  }

  async apply(): Promise<AeroUpdateStatus> {
    const staged = this.supported() ? await readStagedRecord(this.paths.workDir) : null
    if (!staged || staged.sha === runningBuildCommit() || this.applying) {
      return this.status()
    }
    // Any other folder (a portable copy, a dev tree, a build run in place) is never swapped.
    if (!(await checkAeroInstallFolder(this.paths))) {
      this.applyFailure = `This copy is not an Aero Orca install; run pnpm aero:install first (it marks ${AERO_INSTALL_MARKER_NAME} in the folder)`
      return this.status()
    }
    let folder: string | null = null
    try {
      folder = await mkdtemp(join(tmpdir(), 'aero-orca-apply-'))
      await writeFile(join(folder, AERO_HELPER_FILE_NAME), buildAeroSwapScript(), 'utf8')
      const environment = buildAeroSwapEnvironment({
        pid: process.pid,
        installDir: this.paths.installDir,
        stagedDir: join(this.paths.workDir, `staged-${staged.sha}`),
        stagedRecordPath: join(this.paths.workDir, 'staged.json'),
        executableName: AERO_EXECUTABLE_NAME,
        installMarkerName: AERO_INSTALL_MARKER_NAME,
        logPath: join(this.paths.workDir, 'apply.log'),
        resultPath: join(this.paths.workDir, 'apply-result.txt'),
        helperDir: folder,
        waitSeconds: APPLY_WAIT_SECONDS
      })
      this.applyFailure = null
      this.applying = true
      // Hidden, and started so it outlives the app without a console of its own (see buildAeroSwapLaunch). It
      // starts in its own folder, which is how it is found; the script then moves out before deleting it.
      const launch = buildAeroSwapLaunch()
      spawnProcess({
        program: process.env.ComSpec || 'cmd.exe',
        args: launch.args,
        windowsVerbatimArguments: launch.windowsVerbatimArguments,
        cwd: folder,
        env: { ...process.env, ...environment },
        stdio: 'ignore'
      }).unref()
      await this.options.onBeforeQuit?.()
      app.quit()
      setTimeout(
        () => {
          // The helper relaunches the old build when quit never completes; clear the UI state meanwhile.
          this.applying = false
        },
        (APPLY_WAIT_SECONDS + 10) * 1000
      ).unref()
    } catch (error) {
      this.applying = false
      this.applyFailure = message(error)
      if (folder) {
        await rm(folder, { recursive: true, force: true }).catch(() => undefined)
      }
    }
    return this.status()
  }
}

export const aeroUpdater = new AeroUpdater()
