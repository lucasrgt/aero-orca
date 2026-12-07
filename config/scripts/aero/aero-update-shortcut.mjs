import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { spawnSync } from 'node:child_process'

const SCRIPT =
  '$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:AERO_LNK);' +
  '$s.TargetPath=$env:AERO_TARGET;$s.WorkingDirectory=$env:AERO_WORKDIR;' +
  '$s.Description="Aero Orca";$s.Save()'

/** Creates or refreshes the Start menu shortcut; paths travel in the environment so no quoting is involved. */
export function writeStartMenuShortcut({ shortcutPath, target, workingDirectory }) {
  mkdirSync(dirname(shortcutPath), { recursive: true })
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', SCRIPT],
    {
      env: {
        ...process.env,
        AERO_LNK: shortcutPath,
        AERO_TARGET: target,
        AERO_WORKDIR: workingDirectory
      },
      encoding: 'utf8',
      windowsHide: true
    }
  )
  if (result.status !== 0) {
    throw new Error(`Could not write the shortcut: ${result.stderr || result.error?.message}`)
  }
}
