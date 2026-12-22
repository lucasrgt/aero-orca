import { isAeroAutopilotTestPath } from './aero-autopilot-proof'
import { readAeroNamedTestResult } from './aero-autopilot-test-output'

/** autopilot_runner.rs `is_bug_card` without its title words: the category, the pipeline or a label. */
export function isAeroAutopilotBug(card: {
  category: string
  pipeline: string
  desc: string
}): boolean {
  const labels = card.desc.split('\n').find((line) => /^\s*labels:/i.test(line)) ?? ''
  return (
    /(?:^|[^a-z])(?:bugs?|bug-?fix|hot-?fix|defect|regression)(?:$|[^a-z])/i.test(card.category) ||
    card.pipeline.trim() === 'bugfix' ||
    /[,:\s]bug(?:[,\s]|$)/i.test(labels)
  )
}

/** autopilot_runner.rs `is_test_path`: wider than a binding's test file, so fixtures travel with their test. */
export function isAeroAutopilotRegressionPath(path: string): boolean {
  if (isAeroAutopilotTestPath(path)) {
    return true
  }
  const segments = path.split('/')
  const file = segments.pop() ?? ''
  return (
    segments.some((part) => /^(e2e|__mocks__|fixtures|testdata|tests?|specs?)$/i.test(part)) ||
    /(Test|Tests|Spec)(\.[^.]*)?$/.test(file)
  )
}

/** Splits `git diff --name-status -z --no-renames` into the test paths to restore and to remove. */
export function splitAeroAutopilotRegressionChanges(diff: string): {
  restored: string[]
  removed: string[]
} {
  const parts = diff.split('\0').filter(Boolean)
  const restored: string[] = [],
    removed: string[] = []
  for (let index = 0; index < parts.length; index += 2) {
    const status = parts[index],
      path = parts[index + 1]
    if (path === undefined || !/^[AMDT]$/.test(status)) {
      throw new Error('Git returned an unexpected change listing')
    }
    if (isAeroAutopilotRegressionPath(path)) {
      ;(status === 'D' ? removed : restored).push(path)
    }
  }
  return { restored, removed }
}

type TestRun = { status: 'pass' | 'fail' | 'timeout'; detail: string; output: string }

/**
 * Why a run without the fix is not a RED, or '' when one of the bound tests failed on an assertion. A
 * missing module, script or runner fails the command too, and says nothing about the bug.
 */
export function aeroAutopilotRedVerdict(check: TestRun, tests: readonly string[]): string {
  if (check.status === 'pass') {
    return 'the regression test also passes without the fix'
  }
  if (check.status === 'timeout') {
    return 'the tests timed out without the fix'
  }
  if (check.detail) {
    return `the tests without the fix prove nothing: ${check.detail}`
  }
  const results = tests.map((name) => readAeroNamedTestResult(check.output, name))
  if (results.includes('assertion')) {
    return ''
  }
  return results.includes('other-failure')
    ? 'without the fix the regression test stops on an error, not on a failed assertion'
    : 'the test output without the fix does not show the bound regression test failing'
}

/** Why a run with the fix is not a GREEN, or ''. */
export function aeroAutopilotGreenVerdict(check: TestRun, tests: readonly string[]): string {
  if (check.status !== 'pass') {
    return `the tests did not pass again with the fix${check.detail ? `: ${check.detail}` : ''}`
  }
  return tests.every((name) => readAeroNamedTestResult(check.output, name) === 'skipped')
    ? 'the regression test is skipped with the fix'
    : ''
}
