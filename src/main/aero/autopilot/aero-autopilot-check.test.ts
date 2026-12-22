import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { runAeroAutopilotCheck } from './aero-autopilot-check'
import { posixProcessGroupQuiet } from '@orca/process-host/process-tree-termination'

test.each(['ignore', 'inherit'])(
  'a successful policy command cannot leave an orphan with %s stdio',
  async (stdio) => {
    const root = await mkdtemp(join(tmpdir(), 'aero-autopilot-orphan-'))
    try {
      await writeFile(
        join(root, 'check.cjs'),
        `
      const { spawn, spawnSync } = require('node:child_process');
      const { writeFileSync } = require('node:fs');
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio: '${stdio}'});
      writeFileSync('child.pid', String(child.pid));
      if (process.platform !== 'win32') writeFileSync('group.pid', spawnSync('ps', ['-o', 'pgid=', '-p', String(process.pid)], {encoding:'utf8'}).stdout.trim());
      child.unref();
    `
      )
      const result = await runAeroAutopilotCheck(root, root, 'test', 'node check.cjs')
      expect(result.status).toBe('pass')
      const pid = Number(await readFile(join(root, 'child.pid'), 'utf8'))
      expect(Number.isInteger(pid) && pid > 0).toBe(true)
      if (process.platform === 'win32') {
        expect(() => process.kill(pid, 0)).toThrow()
      } else {
        const group = Number(await readFile(join(root, 'group.pid'), 'utf8'))
        expect(Number.isInteger(group) && group > 0).toBe(true)
        expect(await posixProcessGroupQuiet(group)).toBe(true)
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)

// The child must be started and contained first, which is slow on a loaded Windows runner.
test('cut output and a killed command are reported as proving nothing, whatever the exit code', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aero-autopilot-check-'))
  try {
    await writeFile(
      join(root, 'long.cjs'),
      "process.stdout.write('x'.repeat(3 * 1024 * 1024), () => process.exit(0))"
    )
    const cut = await runAeroAutopilotCheck(root, root, 'test', 'node long.cjs')
    expect(cut).toMatchObject({ status: 'fail', detail: expect.stringContaining('was cut') })
    const killed = await runAeroAutopilotCheck(root, root, 'test', 'exit 137')
    expect(killed).toMatchObject({ status: 'fail', detail: expect.stringContaining('killed') })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 60_000)
