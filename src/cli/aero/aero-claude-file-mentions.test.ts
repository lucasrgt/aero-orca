import { tmpdir } from 'node:os'
import { expect, test } from 'vitest'
import { spawnSourceControlAgent } from '../../main/text-generation/execution/source-control-agent-launch'
import { createAeroJudge } from './aero-judge-process'

const PRINT = 'process.stdout.write(String(process.env.CLAUDE_CODE_DISABLE_FILE_MENTIONS))'

// Without the switch, `@~/.ssh/id_rsa` in a card or a diff sends that file to the model.
test('one-shot agents never attach the files a prompt mentions', async () => {
  const judge = createAeroJudge(
    { judge: 'custom', command: [process.execPath, '-e', PRINT], schema: 1 },
    20,
    {}
  )
  expect(await judge('@~/.ssh/id_rsa')).toBe('1')

  const child = spawnSourceControlAgent({
    binary: process.execPath,
    args: ['-e', PRINT],
    cwd: tmpdir(),
    useCwdForNative: true,
    stdinMode: 'ignore'
  })
  let output = ''
  child.stdout?.on('data', (chunk: Buffer) => {
    output += chunk.toString()
  })
  await expect.poll(() => output, { timeout: 20_000 }).toBe('1')
}, 45_000)
