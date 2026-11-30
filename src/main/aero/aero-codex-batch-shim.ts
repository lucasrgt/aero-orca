import { access } from 'node:fs/promises'
import path from 'node:path'
import type { AgentStartupShell } from '../../shared/agent-launch/startup/tui-agent-startup-shell'
import { resolveCommandOnLocalPath } from '../ipc/command-path/command-path-resolver'

const WINDOWS_BATCH = /\.(?:cmd|bat)$/i

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false
  )

/**
 * Whether a Windows terminal's Codex runs through a batch shim (`codex.cmd`, `codex.bat`). cmd.exe
 * parses a batch file's arguments again, and PowerShell and Git Bash pass an argument without a
 * space unquoted, so the `<session-flags>` of the hooks' trust key becomes an input redirect and
 * Codex never starts. A bare name is resolved as the shell would: PowerShell runs a `.ps1` beside
 * the `.cmd` first and Git Bash the extensionless script (npm installs both), cmd only the batch.
 * Unknown counts as a shim, which only costs the hooks.
 */
export async function codexRunsThroughBatchShim(input: {
  executable: string | null
  shell: AgentStartupShell
  env: Record<string, string>
  cwd: string
  platform?: NodeJS.Platform
}): Promise<boolean> {
  const platform = input.platform ?? process.platform
  if (platform !== 'win32') {
    return false
  }
  const { executable } = input
  if (executable === null || WINDOWS_BATCH.test(executable)) {
    return true
  }
  const resolved = await resolveCommandOnLocalPath(executable, {
    env: input.env,
    cwd: input.cwd,
    platform
  }).catch(() => null)
  if (resolved === null) {
    // The pane's shell may find one Orca's PATH can't (a profile adding a folder); only Git Bash,
    // which never runs a bare name's batch file, is safe then.
    return input.shell !== 'posix'
  }
  if (!WINDOWS_BATCH.test(resolved)) {
    return false
  }
  const stem = resolved.replace(WINDOWS_BATCH, '')
  if (input.shell === 'powershell') {
    return !(await exists(`${stem}.ps1`))
  }
  if (input.shell === 'posix' && path.win32.extname(executable) === '') {
    return !(await exists(stem))
  }
  return true
}
