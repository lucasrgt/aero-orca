/** What GitHub reports about a delivery, reduced to what an automatic merge depends on. */
export type AeroAutoMergeFacts = {
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  /** URL, head commit, head branch and base branch are the ones the host verified. */
  sameDelivery: boolean
  baseMoved: boolean
  mergeable: string
  checks: { status?: string; conclusion?: string; state?: string }[]
}

export type AeroAutoMergeVerdict = { kind: 'merge' | 'wait' | 'stop'; reason: string }

const PASSED = ['SUCCESS', 'NEUTRAL', 'SKIPPED']

/** autopilot_merge.rs `decide_merge`, with this fork's stricter rule that the base must not have moved. */
export function decideAeroAutoMerge(
  facts: AeroAutoMergeFacts,
  rule: { requireCi: boolean; strategy: string; waitedMs: number; timeoutMs: number }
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
  if (facts.mergeable === 'CONFLICTING') {
    return stop('The pull request conflicts with the base branch')
  }
  if (rule.requireCi) {
    const outcomes = facts.checks.map((check) =>
      check.state
        ? check.state === 'SUCCESS'
          ? 'pass'
          : ['PENDING', 'EXPECTED'].includes(check.state)
            ? 'pending'
            : 'fail'
        : check.status !== 'COMPLETED'
          ? 'pending'
          : PASSED.includes(check.conclusion ?? '')
            ? 'pass'
            : 'fail'
    )
    if (outcomes.includes('fail')) {
      return stop('A check failed on the pull request')
    }
    if (outcomes.length === 0) {
      return wait('No check has been reported yet')
    }
    if (outcomes.includes('pending')) {
      return wait('Checks are still running')
    }
  }
  return { kind: 'merge', reason: '' }
}
