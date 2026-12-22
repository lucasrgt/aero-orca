import { join } from 'node:path'
import {
  aeroAutopilotGreenVerdict,
  aeroAutopilotRedVerdict,
  splitAeroAutopilotRegressionChanges
} from '../../../shared/aero/aero-autopilot-regression'
import {
  normalizeAeroAutopilotTestPath,
  type AeroAutopilotBinding
} from '../../../shared/aero/aero-autopilot-proof'
import { readAeroNamedTestResult } from '../../../shared/aero/aero-autopilot-test-output'
import { runAeroAutopilotCheck } from './aero-autopilot-check'
import { runAeroAutopilotGit } from './aero-autopilot-git'

export type AeroAutopilotRedProof = { proof: 'red-green' | 'unproven'; detail: string }

/** The names of the bound tests that live in a file the fix added or changed. */
function boundTests(
  bindings: readonly AeroAutopilotBinding[],
  changed: readonly string[]
): string[] {
  const names = bindings
    .filter((binding) => {
      try {
        return changed.includes(normalizeAeroAutopilotTestPath(binding.test_path))
      } catch {
        return false
      }
    })
    .map((binding) => binding.test_name.trim())
  return [...new Set(names.filter(Boolean))]
}

/**
 * autopilot_runner.rs `prove_red`: the tests of the candidate over the code of the base. The build must
 * pass there and a test bound to a criterion must fail on an assertion. The caller already saw the tests
 * pass with the fix; both sides are repeated once, so a flaky test proves nothing.
 */
export async function proveAeroAutopilotRed(input: {
  root: string
  /** The checkout with the fix where the checks passed. */
  candidate: string
  scratch: string
  base: string
  head: string
  bindings: readonly AeroAutopilotBinding[]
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
  const tests = boundTests(input.bindings, restored)
  if (tests.length === 0) {
    return unproven('no criterion is bound to a test that this fix added or changed')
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
  const run = async (root: string) => {
    const check = await runAeroAutopilotCheck(root, input.scratch, 'test', input.test, input.signal)
    // Before judging: an aborted run also reads as a failed check.
    await input.intact()
    return check
  }
  const first = await run(red)
  // From here on only the tests that failed on an assertion count, so the same one must do it twice.
  const failed = tests.filter((name) => readAeroNamedTestResult(first.output, name) === 'assertion')
  const detail =
    aeroAutopilotRedVerdict(first, tests) ||
    aeroAutopilotGreenVerdict(await run(input.candidate), failed) ||
    aeroAutopilotRedVerdict(await run(red), failed)
  return detail === '' ? { proof: 'red-green', detail } : unproven(detail)
}
