import { join } from 'node:path'
import {
  aeroAutopilotRedVerdict,
  splitAeroAutopilotRegressionChanges
} from '../../../shared/aero/aero-autopilot-regression'
import { runAeroAutopilotCheck } from './aero-autopilot-check'
import { runAeroAutopilotGit } from './aero-autopilot-git'

export type AeroAutopilotRedProof = { proof: 'red-green' | 'unproven'; detail: string }

/**
 * autopilot_runner.rs `prove_red`: the tests of the candidate over the code of the base. The build must
 * pass there and the tests must fail on their own terms; the caller already saw them pass with the fix.
 */
export async function proveAeroAutopilotRed(input: {
  root: string
  scratch: string
  base: string
  head: string
  build: string
  test: string
  /** Refuses moved commits, changed control files and an aborted run; runs after every command. */
  intact: () => Promise<void>
  signal?: AbortSignal
}): Promise<AeroAutopilotRedProof> {
  const unproven = (detail: string): AeroAutopilotRedProof => ({ proof: 'unproven', detail })
  if (!input.test.trim()) {
    return unproven('checks.test is not configured, so no regression test can run')
  }
  if (!input.build.trim()) {
    return unproven('checks.build is empty; it must install and build the copy without the fix')
  }
  const red = join(input.scratch, 'red')
  await runAeroAutopilotGit(input.root, [
    'clone',
    '--no-local',
    '--no-hardlinks',
    '--no-checkout',
    '--',
    input.root,
    red
  ])
  const { restored, removed } = splitAeroAutopilotRegressionChanges(
    await runAeroAutopilotGit(red, [
      'diff',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--name-status',
      '-z',
      input.base,
      input.head
    ])
  )
  if (restored.length === 0) {
    return unproven('no regression test was added or changed')
  }
  await runAeroAutopilotGit(red, ['checkout', '--detach', input.base])
  const fromStdin = ['--pathspec-from-file=-', '--pathspec-file-nul']
  if (removed.length > 0) {
    await runAeroAutopilotGit(red, ['rm', '-q', '-f', ...fromStdin], removed.join('\0'))
  }
  await runAeroAutopilotGit(red, ['checkout', input.head, ...fromStdin], restored.join('\0'))
  await input.intact()
  const build = await runAeroAutopilotCheck(red, input.scratch, 'build', input.build, input.signal)
  await input.intact()
  if (build.status !== 'pass') {
    return unproven('the build fails without the fix, so the test cannot be shown failing')
  }
  const test = await runAeroAutopilotCheck(red, input.scratch, 'test', input.test, input.signal)
  // Before judging: an aborted run also reads as a failed check.
  await input.intact()
  const detail = aeroAutopilotRedVerdict(test)
  return detail === '' ? { proof: 'red-green', detail } : unproven(detail)
}
