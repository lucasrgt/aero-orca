import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { runAeroAutopilotGit } from './aero-autopilot-git'
import { readAeroAutopilotRemote } from './aero-autopilot-delivery'

test('GitHub identity alone cannot authorize insecure credential transports', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aero-delivery-transport-'))
  try {
    await runAeroAutopilotGit(root, ['init'])
    await runAeroAutopilotGit(root, [
      'remote',
      'add',
      'origin',
      'https://github.com/owner/repository.git'
    ])
    expect((await readAeroAutopilotRemote(root)).repository).toBe('owner/repository')
    for (const remote of [
      'http://github.com/owner/repository.git',
      'https://user:secret@github.com/owner/repository.git',
      'https://github.com:444/owner/repository.git',
      'git://github.com/owner/repository.git'
    ]) {
      await runAeroAutopilotGit(root, ['remote', 'set-url', 'origin', remote])
      await expect(readAeroAutopilotRemote(root)).rejects.toThrow('canonical HTTPS or SSH')
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
