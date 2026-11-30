import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { codexRunsThroughBatchShim } from './aero-codex-batch-shim'

const win = {
  env: { PATH: '', PATHEXT: '.COM;.EXE;.BAT;.CMD' },
  cwd: 'C:\\',
  platform: 'win32' as const
}

describe('codexRunsThroughBatchShim', () => {
  let bin = ''
  afterEach(async () => {
    if (bin) {
      await rm(bin, { recursive: true, force: true })
    }
  })

  it('is never true off Windows', async () => {
    expect(
      await codexRunsThroughBatchShim({
        ...win,
        executable: 'codex.cmd',
        shell: 'posix',
        platform: 'linux'
      })
    ).toBe(false)
  })

  it('is true for a batch file the command names, and for a command it cannot read', async () => {
    for (const executable of ['codex.cmd', 'C:\\npm\\CODEX.BAT', null]) {
      expect(await codexRunsThroughBatchShim({ ...win, executable, shell: 'powershell' })).toBe(
        true
      )
    }
  })

  // Real PATH lookup: the shim files only exist as Windows paths on a Windows host.
  it.runIf(process.platform === 'win32')(
    "resolves a bare codex as each shell would, npm's .ps1 and script beside the .cmd included",
    async () => {
      bin = await mkdtemp(join(tmpdir(), 'aero-codex-shim-'))
      const check = (shell: 'powershell' | 'posix' | 'cmd'): Promise<boolean> =>
        codexRunsThroughBatchShim({
          executable: 'codex',
          shell,
          env: { PATH: bin, PATHEXT: '.COM;.EXE;.BAT;.CMD' },
          cwd: bin,
          platform: 'win32'
        })
      // Not found: PowerShell and cmd may still find a batch file through their own PATH.
      expect([await check('powershell'), await check('posix'), await check('cmd')]).toEqual([
        true,
        false,
        true
      ])
      await writeFile(join(bin, 'codex.cmd'), '@echo off\r\n')
      expect([await check('powershell'), await check('posix'), await check('cmd')]).toEqual([
        true,
        true,
        true
      ])
      await writeFile(join(bin, 'codex.ps1'), '')
      expect(await check('powershell')).toBe(false)
      expect(await check('posix')).toBe(true)
      await writeFile(join(bin, 'codex'), '#!/bin/sh\n')
      expect(await check('posix')).toBe(false)
      await rm(join(bin, 'codex.cmd'))
      await writeFile(join(bin, 'codex.exe'), '')
      expect(await check('cmd')).toBe(false)
    }
  )
})
