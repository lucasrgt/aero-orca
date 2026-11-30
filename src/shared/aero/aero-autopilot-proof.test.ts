import { expect, test } from 'vitest'
import {
  aeroAutopilotProofGaps,
  normalizeAeroAutopilotTestPath,
  proveAeroAutopilotCriteria
} from './aero-autopilot-proof'

test('bindings cannot escape the repository or manufacture a complete proof', async () => {
  for (const path of [
    '../test.js',
    '/test.js',
    'C:\\test.js',
    'HEAD:test.js',
    'tests//a.js',
    'tests/./a.js',
    'tests/a\n.js'
  ]) {
    expect(() => normalizeAeroAutopilotTestPath(path)).toThrow()
  }
  expect(normalizeAeroAutopilotTestPath('.\\tests\\a.test.js')).toBe('tests/a.test.js')
  const binding = { index: 1, test_path: 'tests/a.test.js', test_name: 'holds the invariant' }
  const text = async () => ({ kind: 'text' as const, text: 'holds the invariant' })
  const criteria = await proveAeroAutopilotCriteria(2, [binding, binding], 'pass', text)
  expect(criteria.map((proof) => proof.status)).toEqual(['proven', 'unproven'])
  expect((await proveAeroAutopilotCriteria(1, [binding], 'fail', text))[0].status).toBe('unproven')
  expect(
    (
      await proveAeroAutopilotCriteria(1, [binding], 'pass', async () => ({ kind: 'not-regular' }))
    )[0].status
  ).toBe('unproven')
  expect(
    aeroAutopilotProofGaps({
      verificationPassed: true,
      integrityClean: true,
      protectedPaths: [],
      checks: [{ name: 'test', status: 'pass' }],
      nya: 'pass',
      criteria: [criteria[0], criteria[0]],
      expectedCriteria: 2,
      bug: false,
      regressionProof: 'not-applicable',
      verdict: 'ready'
    })
  ).toContain('the acceptance criteria were not all proven in order')
})
