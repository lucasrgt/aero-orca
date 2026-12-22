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
  // Go has no assertions: only a comparison by the test, or testify's, is one.
  /^\s*\S+_test\.go:\d+: .*\bgot\b.*\b(?:want|expected)\b/im,
  /^\s*\S+_test\.go:\d+: .*\b(?:want|expected)\b.*\bgot\b/im,
  /^\s*Error:\s+(?:Not equal|Should )/m
]
const BLOCKERS =
  /Cannot find (?:module|package)|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|ModuleNotFoundError|ImportError|No module named|Missing script|Failed to resolve import|^panic: |\bunresolved import\b|\bSyntaxError\b|\bis not (?:a function|defined|a constructor)\b|\bNameError\b|\bhas no attribute\b/m

const escape = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)

function names(title: string, name: string, numbered: boolean): boolean {
  // Everything before the name is a file, suite or module; "never adds" is not the test "adds".
  const before = String.raw`(?:^\s*|[>›»:./\\]\s*${numbered ? String.raw`|\s` : ''})`
  const after = String.raw`(?=\s*$|\s*\[|\s*:|\s+\([^)]*[\d.][^)]*\)|\s+\d+(?:\.\d+)?\s*m?s\b|\s+-\s+(?:assert|\w*Error)|\s+-{3,}|\s+_{3,}|\s+stdout\b|\s+#)`
  return new RegExp(`${before}${escape(name)}${after}`, 'm').test(title)
}

/** The report must name the bound file: by its path, or by the end of it a runner prints. */
function namesFile(report: string, path: string): boolean {
  const base = path.slice(path.lastIndexOf('/') + 1)
  const mentions = report
    .replaceAll('\\', '/')
    .matchAll(new RegExp(String.raw`[^\s'"()<>|,]*${escape(base)}(?![\w.-])`, 'g'))
  return [...mentions].some(([mention]) => {
    const found = `/${mention.replace(/^(?:file:\/+|\.\/+|\/+)/, '')}`
    return `/${path}`.endsWith(found) || found.endsWith(`/${path}`)
  })
}

export type AeroBoundTest = { path: string; name: string }

/** Unknown formats read as `not-seen`, never as a failing test. */
export function readAeroNamedTestResult(
  output: string,
  { path, name }: AeroBoundTest
): AeroNamedTestResult {
  const lines = output.replaceAll(ANSI, '').split(/\r?\n/)
  const boundary = (line: string) => FAILED.test(line) || SKIPPED.test(line) || OTHER.test(line)
  let result: AeroNamedTestResult = 'not-seen',
    file = ''
  for (const [index, line] of lines.entries()) {
    // Jest names the file once, above its failing tests.
    file = /^\s*FAIL\s+\S+\s*(?:\([\d.]+ m?s\))?$/.test(line) ? line : file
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
    if (!namesFile(`${file}\n${report}`, path)) {
      continue
    }
    if (!BLOCKERS.test(report) && ASSERTIONS.some((pattern) => pattern.test(report))) {
      return 'assertion'
    }
    result = 'other-failure'
  }
  return result
}
