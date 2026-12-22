export type AeroPullRequestCheck = {
  /** A check run has a name and maybe a workflow; a commit status has a context. */
  name?: string
  workflowName?: string
  context?: string
  status?: string
  conclusion?: string
  state?: string
}

/** What GitHub reports about a delivery, reduced to what an automatic merge depends on. */
export type AeroAutoMergeFacts = {
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  isDraft: boolean
  /** URL, head commit, head branch and base branch are the ones the host verified. */
  sameDelivery: boolean
  baseMoved: boolean
  /** A reviewer's last verdict asks for changes. */
  changesRequested: boolean
  mergeable: string
  mergeStateStatus: string
  checks: AeroPullRequestCheck[]
}

/** `ready`: nothing says no yet, so the draft is marked ready and its checks can run. */
export type AeroAutoMergeVerdict = { kind: 'merge' | 'ready' | 'wait' | 'stop'; reason: string }

/** The names of the reported checks; two equal lists mean that no check was added in between. */
export function aeroCheckList(checks: readonly AeroPullRequestCheck[]): string {
  return JSON.stringify(
    checks
      .map((check) => `${check.workflowName ?? ''}/${check.name ?? check.context ?? ''}`)
      .toSorted()
  )
}

/** The checks a policy requires that are absent or have not passed. */
export function missingAeroRequiredChecks(
  checks: readonly AeroPullRequestCheck[],
  required: readonly string[]
): string[] {
  return required.filter((name) => {
    const named = checks.filter((check) => (check.name ?? check.context) === name)
    return named.length === 0 || named.some((check) => outcomeOf(check) !== 'pass')
  })
}

/** Checks that start when a draft becomes ready take a moment to be listed. */
const READY_SETTLE_MS = 60_000

function outcomeOf(check: AeroPullRequestCheck): 'pass' | 'skipped' | 'pending' | 'fail' {
  const outcome = check.state ?? (check.status === 'COMPLETED' ? check.conclusion : undefined)
  if (outcome === 'SUCCESS') {
    return 'pass'
  }
  if (outcome === undefined || ['PENDING', 'EXPECTED', ''].includes(outcome)) {
    return 'pending'
  }
  return ['NEUTRAL', 'SKIPPED'].includes(outcome) ? 'skipped' : 'fail'
}

/** autopilot_merge.rs `decide_merge`, with this fork's stricter rule that the base must not have moved. */
export function decideAeroAutoMerge(
  facts: AeroAutoMergeFacts,
  rule: {
    requireCi: boolean
    requiredChecks: readonly string[]
    strategy: string
    waitedMs: number
    timeoutMs: number
    /** This app marked the draft ready, or saw the pull request out of draft, before this look. */
    wasReady: boolean
    /** Time since the pull request was first seen out of draft. */
    readyForMs: number
    /** `aeroCheckList` of the previous look out of draft, or null on the first one. */
    previousChecks: string | null
  }
): AeroAutoMergeVerdict {
  const stop = (reason: string): AeroAutoMergeVerdict => ({ kind: 'stop', reason })
  const wait = (reason: string): AeroAutoMergeVerdict =>
    rule.waitedMs >= rule.timeoutMs
      ? stop(`Timed out after ${Math.round(rule.timeoutMs / 60_000)} minutes: ${reason}`)
      : { kind: 'wait', reason }
  if (!facts.sameDelivery) {
    return stop('The pull request changed after it was verified')
  }
  if (facts.state === 'CLOSED') {
    return stop('The pull request was closed without being merged')
  }
  // Somebody merged it: the evaluation confirms it is the verified commit before recording it.
  if (facts.state === 'MERGED') {
    return { kind: 'merge', reason: '' }
  }
  if (rule.strategy !== 'merge') {
    return stop('Only the merge strategy keeps the verified commit; merge this one by hand')
  }
  if (facts.baseMoved) {
    return stop('The base branch moved after the delivery was verified')
  }
  if (facts.changesRequested) {
    return stop('A reviewer requested changes on the pull request')
  }
  if (facts.mergeable === 'CONFLICTING' || facts.mergeStateStatus === 'DIRTY') {
    return stop('The pull request conflicts with the base branch')
  }
  const outcomes = facts.checks.map(outcomeOf)
  if (rule.requireCi && outcomes.includes('fail')) {
    return stop('A check failed on the pull request')
  }
  if (facts.isDraft && rule.wasReady) {
    return stop('Somebody turned the pull request back into a draft')
  }
  if (facts.isDraft) {
    return { kind: 'ready', reason: 'Marked ready for review; waiting for its checks' }
  }
  if (rule.requireCi || rule.requiredChecks.length > 0) {
    if (rule.readyForMs < READY_SETTLE_MS || rule.previousChecks !== aeroCheckList(facts.checks)) {
      return wait('Waiting for the checks of the pull request to start')
    }
    const missing = missingAeroRequiredChecks(facts.checks, rule.requiredChecks)
    if (missing.length > 0) {
      return wait(`Waiting for the checks the policy requires: ${missing.join(', ')}`)
    }
  }
  if (rule.requireCi) {
    if (outcomes.length === 0) {
      return wait('No check has been reported yet')
    }
    if (outcomes.includes('pending')) {
      return wait('Checks are still running')
    }
    if (!outcomes.includes('pass')) {
      return wait('Every check was skipped, so nothing proves the pull request')
    }
  }
  if (facts.mergeable !== 'MERGEABLE' || facts.mergeStateStatus !== 'CLEAN') {
    return wait('GitHub has not confirmed a clean, mergeable pull request')
  }
  return { kind: 'merge', reason: '' }
}
