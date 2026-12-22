import { expect, test } from 'vitest'
import { readAeroNamedTestResult as read } from './aero-autopilot-test-output'

const NAME = 'adds two numbers'

test('an assertion failure of the named test is recognised in each runner format', () => {
  const outputs: Record<string, string> = {
    vitest: ` ❯ tests/sum.test.ts (1 test | 1 failed) 5ms
   × math > ${NAME} 4ms
     → expected 3 to be 4 // Object.is equality

 FAIL  tests/sum.test.ts > math > ${NAME}
AssertionError: expected 3 to be 4 // Object.is equality

- Expected
+ Received`,
    vitestShared: ` FAIL  tests/sum.test.ts > ${NAME}
 FAIL  tests/sum.test.ts > adds three numbers
\u001B[31mAssertionError\u001B[39m: expected 3 to be 4`,
    jest: `  ● math › ${NAME}

    expect(received).toBe(expected) // Object.is equality

    Expected: 4
    Received: 3`,
    nodeSpec: `✖ ${NAME} (1.2345ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  3 !== 4`,
    nodeTap: `not ok 1 - ${NAME}
  ---
  duration_ms: 1.2
  failureType: 'testCodeFailure'
  code: 'ERR_ASSERTION'
  ...`,
    mocha: `  1) math
       ${NAME}:

      AssertionError [ERR_ASSERTION]: 3 == 4`,
    rspec: `  1) Math ${NAME}
     Failure/Error: expect(sum).to eq(4)

       expected: 4
            got: 3`
  }
  for (const [runner, output] of Object.entries(outputs)) {
    expect([runner, read(output, NAME)]).toEqual([runner, 'assertion'])
  }
  const pytest = `____________ test_adds ____________

    def test_adds():
>       assert add(1, 2) == 4
E       assert 3 == 4

tests/test_sum.py:4: AssertionError`
  expect(read(pytest, 'test_adds')).toBe('assertion')
  expect(read('FAILED tests/test_sum.py::test_adds - assert 3 == 4', 'test_adds')).toBe('assertion')
  expect(
    read('--- FAIL: TestAdds (0.00s)\n    sum_test.go:9: got 3, want 4\nFAIL', 'TestAdds')
  ).toBe('assertion')
  expect(
    read(
      "---- tests::adds stdout ----\nthread 'tests::adds' panicked at src/lib.rs:9:5:\nassertion `left == right` failed\n  left: 3\n right: 4",
      'adds'
    )
  ).toBe('assertion')
})

test('a missing module, script, runner or symbol is never an assertion failure', () => {
  for (const [output, expected] of [
    [
      ` FAIL  tests/sum.test.ts [ tests/sum.test.ts ]\nError: Cannot find module '../sum' imported from tests/sum.test.ts`,
      'not-seen'
    ],
    ['npm error Missing script: "test"', 'not-seen'],
    ["'jest' is not recognized as an internal or external command", 'not-seen'],
    [`✖ ${NAME} (1.2ms)\n  Error: Cannot find module '../sum.cjs'`, 'other-failure'],
    // The code frame quotes an expect call, but the test stopped on a TypeError.
    [
      `  ● ${NAME}\n\n    TypeError: sum is not a function\n\n    > 3 |   expect(sum(1, 2)).toBe(4)`,
      'other-failure'
    ],
    [
      `____ test_adds ____\n    def test_adds():\n>       assert add(1, 2) == 4\nE       NameError: name 'add' is not defined`,
      'not-seen'
    ],
    ['', 'not-seen'],
    [`${NAME} failed`, 'not-seen']
  ]) {
    expect([output, read(output, NAME)]).toEqual([output, expected])
  }
  expect(
    read(
      `____ test_adds ____\n>       assert add(1, 2) == 4\nE       NameError: name 'add' is not defined`,
      'test_adds'
    )
  ).toBe('other-failure')
  expect(read('--- FAIL: TestAdds (0.00s)\npanic: runtime error: nil pointer', 'TestAdds')).toBe(
    'other-failure'
  )
})

test('another test with a similar name, or the next one, does not count', () => {
  const failing = 'AssertionError: expected 3 to be 4'
  expect(read(`✖ never ${NAME} (1ms)\n  ${failing}`, NAME)).toBe('not-seen')
  expect(read(`✖ ${NAME} slowly (1ms)\n  ${failing}`, NAME)).toBe('not-seen')
  expect(read(`✖ ${NAME} (1ms)\n  TypeError: x\n✖ another (1ms)\n  ${failing}`, NAME)).toBe(
    'other-failure'
  )
  expect(read(`✔ ${NAME} (1ms)\n✖ another (1ms)\n  ${failing}`, NAME)).toBe('not-seen')
  expect(read(` ↓ math > ${NAME}`, NAME)).toBe('skipped')
  expect(read(`﹣ ${NAME} (0.1ms) # SKIP`, NAME)).toBe('skipped')
})
