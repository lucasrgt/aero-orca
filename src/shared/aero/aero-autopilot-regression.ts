import { isAeroAutopilotTestPath } from './aero-autopilot-proof'

export function isAeroAutopilotBug(category: string, title: string): boolean {
  return /\bbug|\bfix\b/i.test(`${category} ${title}`)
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

/** Why the run without the fix is not a RED, or '' when the tests failed on their own terms. */
export function aeroAutopilotRedVerdict(check: {
  status: 'pass' | 'fail' | 'timeout'
  code: number | null
  tail: string
}): string {
  if (check.status === 'pass') {
    return 'the regression test also passes without the fix'
  }
  if (check.status === 'timeout') {
    return 'the tests timed out without the fix'
  }
  // cmd.exe translates this message; Portuguese Windows is covered by the second spelling.
  const missingRunner =
    /is not recognized as an internal or external command|reconhecido como um comando interno|command not found/i
  return check.code === null ||
    check.code === 0 ||
    [126, 127, 9009].includes(check.code) ||
    missingRunner.test(check.tail)
    ? 'the test runner could not run without the fix, which is not a failing test'
    : ''
}
