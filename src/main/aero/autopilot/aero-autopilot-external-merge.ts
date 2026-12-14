import {
  aeroEvaluationChecksPassed,
  type AeroEvaluationPullRequest
} from './aero-autopilot-evaluation-github'

/** The GitHub calls a human's Merge makes (`AeroExternalDeliveryGitHub.merge`); tests pass a fake. */
export type AeroExternalMergeGitHub = {
  view: (number: string) => Promise<AeroEvaluationPullRequest>
  ready: (number: string, undo: boolean) => Promise<void>
  run: (number: string, strategy: string, sha: string) => Promise<void>
}

export type AeroExternalMergeRequest = {
  number: string
  /** The PR URL and branch the card recorded; GitHub must name exactly these. */
  url: string
  branch: string
  /** The commit AeroFortress verified, from its own records (never the card). */
  sha: string
  baseBranch: string
  strategy: string
  requireCi: boolean
  waiveCi: boolean
  sleep: (ms: number) => Promise<void>
}

const UNKNOWN_RETRIES = 4
const UNKNOWN_WAIT_MS = 2000
const short = (sha: string) => sha.slice(0, 8)

function ciRefusal(pr: AeroEvaluationPullRequest): string | undefined {
  if (aeroEvaluationChecksPassed(pr)) {
    return undefined
  }
  const failed = (pr.statusCheckRollup ?? []).some(
    (check) =>
      check.state === 'FAILURE' ||
      check.state === 'ERROR' ||
      ['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(
        check.conclusion ?? ''
      )
  )
  return failed
    ? 'a check failed; fix it, or waive CI with a comment'
    : 'CI has no completed passing proof; wait for it, or waive CI with a comment'
}

/**
 * autopilot_merge.rs `decide_merge` and `draft_precheck`, with no side effect. `draft` asks only what
 * GitHub already says of a PR still in draft (head, base, conflicts, CI) so that a PR that cannot be
 * merged anyway is left as it is; `ready` is the whole rule and needs a ready PR, because GitHub
 * reports mergeability and the branch rules only for one. A human does not wait, so a `Wait` is a refusal.
 */
export function aeroExternalMergeRefusal(
  pr: AeroEvaluationPullRequest,
  request: Pick<AeroExternalMergeRequest, 'sha' | 'baseBranch' | 'requireCi' | 'waiveCi'>,
  stage: 'draft' | 'ready'
): string | undefined {
  if (pr.state === 'CLOSED') {
    return 'the pull request was closed without being merged'
  }
  if (pr.baseRefName !== request.baseBranch) {
    return `the pull request targets '${pr.baseRefName}', not the base branch '${request.baseBranch}' it was opened against`
  }
  if (pr.headRefOid !== request.sha) {
    return `the pull request head is not the commit AeroFortress verified (verified ${short(request.sha)}, now ${short(pr.headRefOid)})`
  }
  if (stage === 'ready' && (pr.isDraft || pr.mergeStateStatus === 'DRAFT')) {
    return 'the pull request is still a draft'
  }
  if (pr.mergeable === 'CONFLICTING' || pr.mergeStateStatus === 'DIRTY') {
    return 'the pull request conflicts with the base branch'
  }
  if (request.requireCi && !request.waiveCi) {
    const why = ciRefusal(pr)
    if (why !== undefined) {
      return why
    }
  }
  if (stage === 'draft') {
    return undefined
  }
  if (pr.mergeable !== 'MERGEABLE') {
    return 'GitHub has not confirmed that the pull request is mergeable'
  }
  if (pr.mergeStateStatus === 'BLOCKED') {
    return "the base branch's rules block the merge (for example a required review)"
  }
  if (pr.mergeStateStatus === 'BEHIND') {
    return 'the branch is behind the base and the repository requires it up to date'
  }
  const accepted = ['CLEAN', 'HAS_HOOKS', ...(request.waiveCi ? ['UNSTABLE'] : [])]
  if (!accepted.includes(pr.mergeStateStatus)) {
    return `GitHub has not confirmed a clean pull request (its state is ${pr.mergeStateStatus})`
  }
  return undefined
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * autopilot_merge.rs `human_merge`: merges the delivered PR, pinned to the verified commit. A draft is
 * checked first and taken out of draft only when nothing already says no; a refusal after that puts it
 * back as a draft. Whatever `gh pr merge` said, GitHub is asked what happened: a merge that went through
 * is never reported as failed. Returns the merge commit ('' when GitHub did not report it).
 */
export async function mergeAeroExternalDelivery(
  github: AeroExternalMergeGitHub,
  request: AeroExternalMergeRequest
): Promise<string> {
  const { number } = request
  let pr = await github.view(number)
  if (pr.url !== request.url || pr.headRefName !== request.branch) {
    throw new Error('The pull request no longer matches the delivery')
  }
  if (pr.state === 'MERGED') {
    // an earlier merge that was not seen finishing: it counts only at the verified commit
    if (pr.baseRefName === request.baseBranch && pr.headRefOid === request.sha) {
      return pr.mergeCommit?.oid ?? ''
    }
    throw new Error('The pull request was merged, but not at the commit AeroFortress verified')
  }
  if (pr.isDraft) {
    const early = aeroExternalMergeRefusal(pr, request, 'draft')
    if (early !== undefined) {
      throw new Error(`The pull request cannot be merged: ${early}`)
    }
  }
  let undrafted = false
  if (pr.isDraft) {
    await github.ready(number, false)
    undrafted = true
  }
  try {
    pr = undrafted ? await github.view(number) : pr
    // a PR just taken out of draft is UNKNOWN for a moment: give GitHub a few seconds to say
    for (let tries = 0; tries < UNKNOWN_RETRIES && pr.mergeable === 'UNKNOWN'; tries++) {
      await request.sleep(UNKNOWN_WAIT_MS)
      pr = await github.view(number)
    }
    const refusal = aeroExternalMergeRefusal(pr, request, 'ready')
    if (refusal !== undefined) {
      throw new Error(`The pull request cannot be merged: ${refusal}`)
    }
    let notMerged: string | undefined
    try {
      await github.run(number, request.strategy, request.sha)
    } catch (error) {
      notMerged = message(error)
    }
    let merged: AeroEvaluationPullRequest
    try {
      merged = await github.view(number)
    } catch (error) {
      throw new Error(
        `${notMerged ?? 'The merge call returned'}; and the result could not be read back (${message(error)})`,
        { cause: error }
      )
    }
    if (merged.state === 'MERGED' && merged.headRefOid === request.sha) {
      return merged.mergeCommit?.oid ?? ''
    }
    if (merged.state === 'MERGED') {
      throw new Error('The pull request was merged, but not at the commit AeroFortress verified')
    }
    if (merged.state === 'OPEN' && merged.headRefOid !== request.sha) {
      throw new Error(
        `${notMerged ?? 'The merge call returned'}; the pull request head is now ${short(merged.headRefOid)}, not the verified ${short(request.sha)}`
      )
    }
    throw new Error(notMerged ?? 'GitHub reports the pull request as not merged yet')
  } catch (error) {
    if (!undrafted) {
      throw error
    }
    // a PR that cannot be read may be merged, so it is only put back when GitHub says it is open
    const current = await github.view(number).catch(() => null)
    if (current?.state !== 'OPEN') {
      throw error
    }
    const note = await github.ready(number, true).then(
      () => 'the pull request was put back as a draft',
      (undo: unknown) =>
        `the pull request was taken out of draft to ask GitHub and could not be put back: ${message(undo)}`
    )
    throw new Error(`${message(error)} (${note})`, { cause: error })
  }
}
