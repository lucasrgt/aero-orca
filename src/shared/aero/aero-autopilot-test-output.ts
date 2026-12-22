/** How one named test ended, read from what the project's own test runner printed. */
export type AeroNamedTestResult = 'assertion' | 'other-failure' | 'skipped' | 'not-seen'

// oxlint-disable-next-line no-control-regex -- colour codes are control characters.
const ANSI = /\u001B\[[0-9;]*[A-Za-z]/g
const FAILED =
  /^\s*(?:[×✕✗✖●]\s+|not ok \d+ - |--- FAIL: |---- |(?:\[ERROR\]|FAIL(?:ED)?:?|Failed)\s+|\d+\) |_{3,} )/
const NUMBERED = /^\s*\d+\) /
const SKIPPED = /^\s*(?:[↓○⊘﹣]\s+|--- SKIP: |ok \d+ - .*# SKIP\b)|\bSKIPPED\b|\[SKIP\]/i
const OTHER = /^\s*(?:[✓✔√▶]\s|ok \d+ |PASS(?:ED)?\b|--- PASS|=== |={5,}|# Subtest)/
/** A numbered source line of a code frame; it quotes the test, it does not report a result. */
const CODE_FRAME = /^\s*>?\s*\d*\s*\|/
const ASSERTIONS = [
  /^\W*(?:E\s+)?(?:Uncaught )?(?:[\w.]*\.)?Assertion(?:Failed)?Error\b/m,
  /\bcode: '?ERR_ASSERTION\b/,
  /^\s*(?:Error: )?expect\([^)]*\)\.\S/m,
  /^E\s+assert\s/m,
  /^FAILED .* - (?:assert\s|AssertionError)/m,
  /\bassertion (?:`[^`]*` )?failed\b/i,
  /^\s*Failed asserting that /m,
  /\bAssert\.\w+\(\) Failure\b/,
  /^\s*expected:?\s.*\r?\n\s*(?:got|actual|received|but was):?\s/im,
  /^\s*--- FAIL: /m
]
const BLOCKERS =
  /Cannot find (?:module|package)|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|ModuleNotFoundError|ImportError|No module named|Missing script|Failed to resolve import|^panic: |\bunresolved import\b|\bSyntaxError\b/m

const escape = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)

function names(title: string, name: string, numbered: boolean): boolean {
  // Everything before the name is a file, suite or module; "never adds" is not the test "adds".
  const before = String.raw`(?:^\s*|[>›»:./\\]\s*${numbered ? String.raw`|\s` : ''})`
  const after = String.raw`(?=\s*$|\s*\[|\s*:|\s+\([^)]*[\d.][^)]*\)|\s+\d+(?:\.\d+)?\s*m?s\b|\s+-\s+(?:assert|\w*Error)|\s+-{3,}|\s+_{3,}|\s+stdout\b|\s+#)`
  return new RegExp(`${before}${escape(name)}${after}`, 'm').test(title)
}

/** Unknown formats read as `not-seen`, never as a failing test. */
export function readAeroNamedTestResult(output: string, name: string): AeroNamedTestResult {
  const lines = output.replaceAll(ANSI, '').split(/\r?\n/)
  const boundary = (line: string) => FAILED.test(line) || SKIPPED.test(line) || OTHER.test(line)
  let result: AeroNamedTestResult = 'not-seen'
  for (const [index, line] of lines.entries()) {
    const failed = FAILED.exec(line)
    if (!failed) {
      const skipped = SKIPPED.exec(line)
      if (skipped && names(line.slice(skipped.index === 0 ? skipped[0].length : 0), name, false)) {
        result = result === 'not-seen' ? 'skipped' : result
      }
      continue
    }
    const numbered = NUMBERED.test(line)
    let title = line.slice(failed[0].length)
    let end = index + 1
    if (numbered) {
      // Mocha spreads the suite and the test over the lines up to the first blank one.
      while (end < lines.length && lines[end].trim() && !boundary(lines[end])) {
        title += `\n${lines[end++]}`
      }
    }
    if (!names(title, name, numbered)) {
      continue
    }
    // Vitest lists every test that failed the same way above one shared error.
    while (/^\s*FAIL\s/.test(lines[end - 1]) && /^\s*FAIL\s/.test(lines[end] ?? '')) {
      end++
    }
    while (end < lines.length && !boundary(lines[end])) {
      end++
    }
    const report = lines
      .slice(index, end)
      .filter((entry) => !CODE_FRAME.test(entry))
      .join('\n')
    if (!BLOCKERS.test(report) && ASSERTIONS.some((pattern) => pattern.test(report))) {
      return 'assertion'
    }
    result = 'other-failure'
  }
  return result
}
