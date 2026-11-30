import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { runAeroAutopilotGit } from './aero-autopilot-git'
import { assertAeroAutopilotSnapshot, takeAeroAutopilotSnapshot } from './aero-autopilot-snapshot'

test('control-file additions and replacement history invalidate a real repository snapshot', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aero-autopilot-snapshot-'))
  try {
    await runAeroAutopilotGit(root, ['init'])
    const snapshot = await takeAeroAutopilotSnapshot(root)
    await assertAeroAutopilotSnapshot(snapshot)
    await writeFile(join(root, '.git', 'index'), 'hidden index changes')
    await expect(assertAeroAutopilotSnapshot(snapshot)).rejects.toThrow('control files changed')
    await rm(join(root, '.git', 'index'))
    await writeFile(join(root, '.git', 'hooks', 'unexpected'), 'changed')
    await expect(assertAeroAutopilotSnapshot(snapshot)).rejects.toThrow('control files changed')
    await mkdir(join(root, '.git', 'refs', 'replace'))
    await writeFile(join(root, '.git', 'refs', 'replace', 'fixture'), 'replacement')
    await expect(takeAeroAutopilotSnapshot(root)).rejects.toThrow('replacement refs')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
