import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  assertEnvironmentSafe,
  buildAeroSwapEnvironment,
  buildAeroSwapLaunch,
  buildAeroSwapScript
} from './aero-update-swap-script'

const plan = {
  pid: 4242,
  installDir: 'C:\\Users\\João café\\A&B (x)\\Programs\\aero-orca',
  stagedDir: 'C:\\Users\\João café\\aero-orca-update\\staged-abc',
  stagedRecordPath: 'C:\\Users\\João café\\aero-orca-update\\staged.json',
  executableName: 'Orca.exe',
  installMarkerName: '.aero-install',
  logPath: 'C:\\tmp\\apply.log',
  resultPath: 'C:\\tmp\\apply-result.txt',
  helperDir: 'C:\\tmp\\aero-orca-apply-x',
  waitSeconds: 90
}

it('hands paths over in the environment, so the script stays ASCII and never interprets them', () => {
  const env = buildAeroSwapEnvironment(plan)
  expect(env.AERO_INSTALL).toBe(plan.installDir)
  expect(env.AERO_PREV).toBe(`${plan.installDir}.prev`)
  expect(env.AERO_LIMIT).toBe('90')
  const script = buildAeroSwapScript()
  expect([...script].every((char) => char.charCodeAt(0) < 128)).toBe(true)
  expect(script).not.toContain('chcp')
  expect(script).not.toContain('João')
  for (const bad of ['a"b', 'a\nb', 'a\rb', '']) {
    expect(() => assertEnvironmentSafe(bad)).toThrow()
  }
  expect(() => buildAeroSwapEnvironment({ ...plan, installDir: 'C:\\a"b' })).toThrow()
  expect(() => buildAeroSwapEnvironment({ ...plan, pid: 0 })).toThrow()
})

it('moves the old tree aside only after the app exited, and restores it when the new one is not in place', () => {
  const lines = buildAeroSwapScript().split('\r\n')
  const at = (needle: string) => lines.findIndex((line) => line.includes(needle))
  expect(at('tasklist.exe')).toBeLessThan(at('move "%AERO_INSTALL%" "%AERO_PREV%"'))
  expect(at('move "%AERO_INSTALL%" "%AERO_PREV%"')).toBeLessThan(
    at('move "%AERO_STAGED%" "%AERO_INSTALL%"')
  )
  expect(at('move "%AERO_STAGED%" "%AERO_INSTALL%"')).toBeLessThan(
    at('move "%AERO_PREV%" "%AERO_INSTALL%"')
  )
  expect(at('move "%AERO_PREV%" "%AERO_INSTALL%"')).toBeLessThan(at('start "" "%AERO_INSTALL%'))
  // Only an older backup is ever deleted before the new tree is in place.
  const deletes = lines.filter((line) => line.includes('rmdir /s /q "%AERO_PREV%"'))
  expect(deletes).toHaveLength(1)
})

it('retries the rollback, reports a failed rollback distinctly, and calls console tools by full path', () => {
  const script = buildAeroSwapScript()
  expect(script).toContain(':restore')
  expect(script).toContain('GEQ 10 goto :restorefailed')
  expect(script).toContain('failed: rollback failed')
  expect(script).toContain('failed: the new build could not be moved into place')
  for (const tool of ['tasklist', 'find', 'ping']) {
    expect(script).toContain(`"%SystemRoot%\\System32\\${tool}.exe"`)
    expect(script).not.toMatch(new RegExp(`(^|[|&] *)${tool} `, 'm'))
  }
  // The helper removes its own folder, and carries the install marker into the new tree.
  expect(script).toContain('rmdir "%AERO_HELPER_DIR%"')
  expect(script).toContain('copy /y "%AERO_PREV%\\%AERO_MARKER%"')
})

it('starts the helper by bare file name from its own folder, so no path is ever parsed as cmd syntax', () => {
  const launch = buildAeroSwapLaunch()
  expect(launch.windowsVerbatimArguments).toBe(true)
  expect(launch.args).toHaveLength(1)
  expect(launch.args[0]).toBe(
    '/d /v:off /s /c "start "" /b "%ComSpec%" /d /v:off /s /c ".\\apply.cmd""'
  )
  const awkward = ['C:', 'Users', 'A&B (x) 100% ^!'].join(String.fromCharCode(92))
  expect(launch.args[0]).not.toContain('AERO_HELPER')
  expect(buildAeroSwapEnvironment({ ...plan, helperDir: awkward }).AERO_HELPER).toBe(
    join(awkward, 'apply.cmd')
  )
  // The script leaves the helper folder before it removes it.
  const lines = buildAeroSwapScript().split(String.fromCharCode(13, 10))
  expect(lines.findIndex((line) => line.startsWith('cd /d '))).toBeLessThan(
    lines.findIndex((line) => line.includes('rmdir "%AERO_HELPER_DIR%"'))
  )
})
