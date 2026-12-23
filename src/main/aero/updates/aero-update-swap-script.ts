import { join } from 'node:path'

export type AeroSwapPlan = {
  /** The app process that must exit before the install directory can move. */
  pid: number
  installDir: string
  stagedDir: string
  stagedSha: string
  stagedRecordPath: string
  executableName: string
  installMarkerName: string
  logPath: string
  resultPath: string
  /** Names the last commit swapped in, so opening the app never reinstalls a build the user rolled back. */
  appliedPath: string
  /** A folder the caller created: one swap at a time. */
  lockDir: string
  /** The folder holding apply.cmd; the helper deletes it when it is done. */
  helperDir: string
  waitSeconds: number
}

/**
 * The helper has no console (and so no code page), which garbles non-ASCII paths written into a batch file.
 * Values therefore travel in the environment, which carries UTF-16, and the script itself stays ASCII.
 * A value can only be refused when it holds a quote, a line break or NUL, none of which a Windows path can.
 */
export function assertEnvironmentSafe(value: string): string {
  if (/["\r\n\0]/.test(value) || value.length === 0) {
    throw new Error(`Cannot hand this value to the apply helper: ${JSON.stringify(value)}`)
  }
  return value
}

/** The environment the helper reads; merge it over the app's own environment when spawning. */
export function buildAeroSwapEnvironment(plan: AeroSwapPlan): Record<string, string> {
  if (!Number.isInteger(plan.pid) || plan.pid <= 0) {
    throw new Error('The apply helper needs the app process id')
  }
  return {
    AERO_PID: String(plan.pid),
    AERO_INSTALL: assertEnvironmentSafe(plan.installDir),
    AERO_STAGED: assertEnvironmentSafe(plan.stagedDir),
    AERO_SHA: assertEnvironmentSafe(plan.stagedSha),
    AERO_OUT: assertEnvironmentSafe(`${plan.installDir}.out`),
    AERO_PREV: assertEnvironmentSafe(`${plan.installDir}.prev`),
    AERO_RECORD: assertEnvironmentSafe(plan.stagedRecordPath),
    AERO_EXE: assertEnvironmentSafe(plan.executableName),
    AERO_MARKER: assertEnvironmentSafe(plan.installMarkerName),
    AERO_LOG: assertEnvironmentSafe(plan.logPath),
    AERO_RESULT: assertEnvironmentSafe(plan.resultPath),
    AERO_APPLIED: assertEnvironmentSafe(plan.appliedPath),
    AERO_LOCK: assertEnvironmentSafe(plan.lockDir),
    AERO_HELPER_DIR: assertEnvironmentSafe(plan.helperDir),
    AERO_HELPER: assertEnvironmentSafe(join(plan.helperDir, AERO_HELPER_FILE_NAME)),
    AERO_LIMIT: String(Math.max(1, Math.floor(plan.waitSeconds)))
  }
}

export const AERO_HELPER_FILE_NAME = 'apply.cmd'
/** The helper's first act: until it exists, the helper can still die with the app that started it. */
export const AERO_HELPER_STARTED_NAME = 'started'

const TASKLIST = '"%SystemRoot%\\System32\\tasklist.exe"'
const FIND = '"%SystemRoot%\\System32\\find.exe"'
const PING = '"%SystemRoot%\\System32\\ping.exe"'
const POWERSHELL = '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"'
const RESTORE_ATTEMPTS = 10
// Crashpad's handler lives as long as the agents' daemon and pins the old tree, and then its backup.
const STOP_ORPHANED_CRASH_HANDLERS = [
  '$exe = Join-Path $env:AERO_INSTALL $env:AERO_EXE',
  "$all = Get-CimInstance Win32_Process -Filter ('Name=''' + $env:AERO_EXE + '''') -OperationTimeoutSec 10 | Where-Object { $_.ExecutablePath -ieq $exe }",
  "$all | Where-Object { $_.CommandLine -match '--type=crashpad-handler' -and $all.ProcessId -notcontains $_.ParentProcessId } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
].join('; ')

/**
 * The helper outlives the app. The old tree moves aside only after the app exited and every handle in it
 * closed (a rename of a directory with a running image fails), and any failure moves it back, retrying
 * the way the first move does. The previous backup is replaced only once the new build is in place.
 * Console tools run by full path so nothing on PATH can stand in for them.
 */
export function buildAeroSwapScript(): string {
  return [
    '@echo off',
    // No setlocal: its implicit endlocal at the end of the script would restore the working directory, which is
    // the helper folder, and then the folder could not be removed. The launcher already runs cmd with /v:off.
    `>"%AERO_HELPER_DIR%\\${AERO_HELPER_STARTED_NAME}" echo 1`,
    // Leave the helper folder (the caller's cwd) so it can be removed at the end, and relaunch from a stable folder.
    'cd /d "%AERO_INSTALL%\\.."',
    'set /a WAITED=0',
    'set /a RESTORES=0',
    'if /I not "%AERO_INSTALL:~0,2%"=="%AERO_STAGED:~0,2%" (>"%AERO_RESULT%" echo failed: the staged build is on another drive & goto :relaunch)',
    '>>"%AERO_LOG%" echo waiting for the app to exit',
    ':waitapp',
    `${TASKLIST} /FI "PID eq %AERO_PID%" /FO CSV /NH 2>nul | ${FIND} /I ".exe" >nul`,
    'if errorlevel 1 goto :moveold',
    'if %WAITED% GEQ %AERO_LIMIT% (>"%AERO_RESULT%" echo failed: the app did not exit in time & goto :relaunch)',
    `${PING} -n 2 127.0.0.1 >nul`,
    'set /a WAITED+=1',
    'goto :waitapp',
    ':moveold',
    `${POWERSHELL} -NoProfile -NonInteractive -Command "${STOP_ORPHANED_CRASH_HANDLERS}" >nul 2>>"%AERO_LOG%"`,
    'if exist "%AERO_OUT%" rmdir /s /q "%AERO_OUT%"',
    'if exist "%AERO_OUT%" (>"%AERO_RESULT%" echo failed: an earlier copy could not be removed & goto :relaunch)',
    ':retrymove',
    'move "%AERO_INSTALL%" "%AERO_OUT%" >nul 2>>"%AERO_LOG%"',
    'if not exist "%AERO_INSTALL%" goto :movenew',
    'if %WAITED% GEQ %AERO_LIMIT% (>"%AERO_RESULT%" echo failed: the install folder stayed in use & goto :relaunch)',
    `${PING} -n 2 127.0.0.1 >nul`,
    'set /a WAITED+=1',
    'goto :retrymove',
    ':movenew',
    'move "%AERO_STAGED%" "%AERO_INSTALL%" >nul 2>>"%AERO_LOG%"',
    'if exist "%AERO_INSTALL%\\%AERO_EXE%" goto :done',
    '>>"%AERO_LOG%" echo the new build is not in place; restoring the previous one',
    'if exist "%AERO_INSTALL%" rmdir /s /q "%AERO_INSTALL%"',
    ':restore',
    'move "%AERO_OUT%" "%AERO_INSTALL%" >nul 2>>"%AERO_LOG%"',
    'if exist "%AERO_INSTALL%\\%AERO_EXE%" (>"%AERO_RESULT%" echo failed: the new build could not be moved into place & goto :relaunch)',
    'set /a RESTORES+=1',
    `if %RESTORES% GEQ ${RESTORE_ATTEMPTS} goto :restorefailed`,
    `${PING} -n 2 127.0.0.1 >nul`,
    'goto :restore',
    ':restorefailed',
    '>>"%AERO_LOG%" echo the previous build could not be restored',
    '>"%AERO_RESULT%" echo failed: rollback failed, the previous build is left in "%AERO_OUT%"',
    'goto :cleanup',
    ':done',
    // The install marker belongs to the folder, not to a build, so it moves forward with every swap.
    'if exist "%AERO_OUT%\\%AERO_MARKER%" copy /y "%AERO_OUT%\\%AERO_MARKER%" "%AERO_INSTALL%\\%AERO_MARKER%" >nul 2>&1',
    'del "%AERO_RECORD%" >nul 2>&1',
    '>"%AERO_APPLIED%" echo %AERO_SHA%',
    '>"%AERO_RESULT%" echo ok',
    'if exist "%AERO_PREV%" rmdir /s /q "%AERO_PREV%"',
    'if not exist "%AERO_PREV%" move "%AERO_OUT%" "%AERO_PREV%" >nul 2>>"%AERO_LOG%"',
    ':relaunch',
    'rmdir "%AERO_LOCK%" >nul 2>&1',
    'start "" "%AERO_INSTALL%\\%AERO_EXE%"',
    ':cleanup',
    'rmdir "%AERO_LOCK%" >nul 2>&1',
    `del "%AERO_HELPER_DIR%\\${AERO_HELPER_STARTED_NAME}" >nul 2>&1`,
    // The batch file and its folder go last: the shell stops reading the file, then the rest of the line runs. The file is named by AERO_HELPER, because %~f0 does not survive a path holding a percent sign.
    '(goto) 2>nul & del "%AERO_HELPER%" & rmdir "%AERO_HELPER_DIR%"',
    ''
  ].join('\r\n')
}

/**
 * How to start the helper so it outlives the app. libuv puts every non-detached child in a job object that is
 * killed with its parent, so a plain spawn dies with the app, and a detached cmd has no console at all (every
 * console tool it runs then flashes a window). A hidden cmd that `start /b`s the helper avoids both: the helper
 * is a grandchild, which escapes the job silently, and it shares the hidden console.
 *
 * The helper is named by a relative `.\file` (cmd skips the working directory for a bare name when
 * NoDefaultCurrentDirectoryInExePath is set) and the caller starts cmd with the helper folder as its working
 * directory, so no path is ever written into a command line: a path holding & ^ ! % or parentheses (all legal
 * in a Windows user name) cannot be parsed as cmd syntax or have its characters expanded. Delayed expansion
 * stays off, which keeps the helper's final `(goto) 2>nul & del ...` line, run by the cmd process itself after
 * the script ended, from eating a `!` in a path. The script moves its own cwd to the install's parent first.
 */
export function buildAeroSwapLaunch(): { args: string[]; windowsVerbatimArguments: true } {
  const inner = `start "" /b "%ComSpec%" /d /v:off /s /c ".\\${AERO_HELPER_FILE_NAME}"`
  return { args: [`/d /v:off /s /c "${inner}"`], windowsVerbatimArguments: true }
}
