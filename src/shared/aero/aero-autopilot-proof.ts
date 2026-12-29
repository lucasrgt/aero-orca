import { errorMessage } from '../errors/error-message'

export type AeroAutopilotBinding = { index: number; test_path: string; test_name: string }
export type AeroAutopilotCriterionProof = AeroAutopilotBinding & {
  status: 'proven' | 'unproven'
  reason: string
}
export type AeroAutopilotTestFile =
  | { kind: 'text'; text: string }
  | { kind: 'missing' | 'not-regular' | 'too-large' }

export function normalizeAeroAutopilotTestPath(given: string): string {
  const path = given.trim().replaceAll('\\', '/').replace(/^\.\//, '')
  if (
    !path ||
    path.startsWith('/') ||
    path.includes(':') ||
    [...path].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error('the test path is not a plain repository-relative path')
  }
  return path
}

export function isAeroAutopilotTestPath(path: string): boolean {
  return /(^|\/)(tests?|__tests__|specs?)(\/|$)|(^|\/)(test_[^/]+|[^/]+(?:[._-](?:test|spec))(?:\.[^/]+)?)$/.test(
    path
  )
}

async function verifyBinding(
  binding: AeroAutopilotBinding,
  testCheck: string,
  read: (path: string) => Promise<AeroAutopilotTestFile>
): Promise<string> {
  let path: string
  try {
    path = normalizeAeroAutopilotTestPath(binding.test_path)
  } catch (error) {
    return errorMessage(error)
  }
  if (!isAeroAutopilotTestPath(path)) {
    return 'the binding does not name a test file'
  }
  const name = binding.test_name.trim()
  if (!name || name.length > 200 || /[\r\n]/.test(name)) {
    return 'the binding needs a one-line test name of at most 200 characters'
  }
  const file = await read(path)
  if (file.kind !== 'text') {
    return `the test file is ${file.kind} at the verified commit`
  }
  if (!file.text.includes(name)) {
    return 'the test name is absent from the verified test file'
  }
  return testCheck === 'pass' ? '' : `checks.test did not pass (${testCheck})`
}

/** Mirrors Aero's measured binding contract; it does not infer test semantics from its name. */
export async function proveAeroAutopilotCriteria(
  count: number,
  bindings: readonly AeroAutopilotBinding[],
  testCheck: string,
  read: (path: string) => Promise<AeroAutopilotTestFile>
): Promise<AeroAutopilotCriterionProof[]> {
  if (!Number.isInteger(count) || count < 1 || count > 12 || bindings.length > 24) {
    throw new Error('Autopilot requires 1 to 12 criteria and at most 24 test bindings')
  }
  const proofs: AeroAutopilotCriterionProof[] = []
  for (let index = 1; index <= count; index++) {
    let proof: AeroAutopilotCriterionProof = {
      index,
      test_path: '',
      test_name: '',
      status: 'unproven',
      reason: 'the agent bound no test to this criterion'
    }
    let first = true
    for (const binding of bindings.filter((entry) => entry.index === index)) {
      const reason = await verifyBinding(binding, testCheck, read)
      if (first || reason === '') {
        proof = { ...binding, status: reason === '' ? 'proven' : 'unproven', reason }
        first = false
      }
      if (reason === '') {
        proof.test_path = normalizeAeroAutopilotTestPath(binding.test_path)
        proof.test_name = binding.test_name.trim()
        break
      }
    }
    proofs.push(proof)
  }
  return proofs
}

export type AeroAutopilotProofFacts = {
  verificationPassed: boolean
  integrityClean: boolean
  protectedPaths: readonly string[]
  /** `detail`: why the command's own result proves nothing, such as cut output or a kill. */
  checks: readonly { name: string; status: string; detail?: string }[]
  nya: 'pass' | 'not-applicable' | 'fail' | 'error'
  criteria: readonly AeroAutopilotCriterionProof[]
  expectedCriteria: number
  bug: boolean
  regressionProof: 'not-applicable' | 'red-green' | 'unproven'
  /** Why a bug fix is unproven. */
  regressionDetail?: string
  verdict: string
}

export function aeroAutopilotProofGaps(facts: AeroAutopilotProofFacts): string[] {
  const gaps: string[] = []
  if (!facts.verificationPassed) {
    gaps.push('the run did not pass host verification')
  }
  if (!facts.integrityClean) {
    gaps.push('tampering or an unexpected change was detected')
  }
  if (facts.protectedPaths.length > 0) {
    gaps.push('a protected path was touched')
  }
  if (facts.checks.length === 0) {
    gaps.push('no proof command ran')
  }
  for (const check of facts.checks) {
    if (check.status !== 'pass') {
      gaps.push(
        check.detail
          ? `checks.${check.name} is not proven: ${check.detail}`
          : `checks.${check.name} is ${check.status}`
      )
    }
  }
  if (facts.nya !== 'pass' && facts.nya !== 'not-applicable') {
    gaps.push(`NYA gate: ${facts.nya}`)
  }
  if (
    facts.expectedCriteria < 1 ||
    facts.expectedCriteria > 12 ||
    facts.criteria.length !== facts.expectedCriteria ||
    facts.criteria.some((proof, index) => proof.index !== index + 1 || proof.status !== 'proven')
  ) {
    gaps.push('the acceptance criteria were not all proven in order')
  }
  if (facts.bug && facts.regressionProof !== 'red-green') {
    gaps.push(
      `the bug fix has no regression proof${facts.regressionDetail ? `: ${facts.regressionDetail}` : ''}`
    )
  }
  if (facts.verdict !== 'ready') {
    gaps.push('the card is not ready without a plan gate')
  }
  return gaps
}
