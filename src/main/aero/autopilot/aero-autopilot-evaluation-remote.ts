import type { AeroAutopilotEvaluationContext } from './aero-autopilot-evaluation-context'
import {
  AeroMergeNotReadyError,
  aeroEvaluationChangesRequested,
  aeroEvaluationGitHub,
  readAeroEvaluationPullRequest,
  assertAeroMergeBranchUnprotected,
  assertAeroEvaluationPullRequest
} from './aero-autopilot-evaluation-github'
import {
  mergeAeroVerifiedCommit,
  confirmAeroVerifiedMerge,
  AeroUnappliedMergeError
} from './aero-autopilot-merge'

const UNKNOWN_RETRIES = 5
const UNKNOWN_WAIT_MS = 2000

export async function settleAeroEvaluationRemote(
  context: AeroAutopilotEvaluationContext & { automatic?: boolean },
  beforeMutation: () => void,
  onPrepared: (sha: string) => Promise<void>
) {
  const { input, source, receipt, number, policy } = context
  const gh = (args: string[]) => aeroEvaluationGitHub(source, receipt.repository, args)
  const read = () => readAeroEvaluationPullRequest(source, receipt.repository, number)
  let pr = await read()
  const sameDelivery = () =>
    pr.url === receipt.pr &&
    pr.headRefOid === receipt.verification.verified_sha &&
    pr.headRefName === receipt.branch &&
    pr.baseRefName === receipt.base_branch
  if (context.resuming) {
    if (
      input.action === 'merge' &&
      context.saved?.prepared_merge &&
      (await confirmAeroVerifiedMerge(context, context.saved.prepared_merge))
    ) {
      return { mergeCommit: context.saved.prepared_merge, deliveryChanged: !sameDelivery() }
    }
    if (!sameDelivery()) {
      throw new Error('The remote delivery changed and no recorded merge could be confirmed')
    }
    if (
      input.action === 'merge' &&
      pr.state === 'MERGED' &&
      pr.mergeCommit?.oid &&
      (await confirmAeroVerifiedMerge(context, pr.mergeCommit.oid))
    ) {
      return { mergeCommit: pr.mergeCommit.oid, deliveryChanged: false }
    }
    if (input.action !== 'merge' && pr.state === 'CLOSED') {
      return { mergeCommit: '', deliveryChanged: false }
    }
    if (pr.state === 'OPEN') {
      throw new AeroUnappliedMergeError(
        'The saved operation was not applied to the confirmed delivery; choose a new evaluation'
      )
    }
    throw new Error(
      'The saved remote operation could not be confirmed; inspect the delivery before retrying'
    )
  }
  if (!sameDelivery()) {
    throw new Error('The pull request no longer matches the verified delivery')
  }
  if (input.action !== 'merge') {
    if (pr.state === 'MERGED') {
      throw new Error(
        'This pull request was already merged; it cannot be discarded or returned for changes'
      )
    }
    await context.assertCurrent()
    if (pr.state === 'OPEN') {
      beforeMutation()
      await gh(['pr', 'close', number])
    }
    pr = await read()
    if (pr.state !== 'CLOSED' || !sameDelivery()) {
      throw new Error('GitHub did not confirm closure of the verified delivery')
    }
    return { mergeCommit: '', deliveryChanged: false }
  }
  if (pr.state === 'MERGED' && pr.mergeCommit?.oid) {
    if (await confirmAeroVerifiedMerge(context, pr.mergeCommit.oid)) {
      return { mergeCommit: pr.mergeCommit.oid, deliveryChanged: false }
    }
    throw new Error('The external merge is not the original verified integration')
  }
  if (policy.merge.strategy !== 'merge') {
    throw new Error('Atomic verified-base delivery supports merge commits only')
  }
  // Nobody approved this one by hand, so it only finishes a pull request that is already ready.
  if (
    context.automatic &&
    pr.state === 'OPEN' &&
    (pr.isDraft || aeroEvaluationChangesRequested(pr))
  ) {
    throw new AeroMergeNotReadyError('The pull request is a draft or a reviewer requested changes')
  }
  const settled = async () => {
    // GitHub takes a moment to say whether a pull request just marked ready can be merged.
    for (let tries = 0; tries < UNKNOWN_RETRIES && pr.mergeable === 'UNKNOWN'; tries++) {
      await new Promise((resolve) => setTimeout(resolve, UNKNOWN_WAIT_MS))
      pr = await read()
    }
  }
  if (pr.state === 'OPEN' && !pr.isDraft && !context.automatic) {
    await settled()
  }
  assertAeroEvaluationPullRequest(pr, receipt, policy.merge.require_ci, input.waiveCi)
  await assertAeroMergeBranchUnprotected(source, receipt.repository, receipt.base_branch)
  let undrafted = false
  try {
    if (pr.state === 'OPEN' && pr.isDraft) {
      await context.assertCurrent()
      beforeMutation()
      await gh(['pr', 'ready', number])
      undrafted = true
      pr = await read()
      await settled()
    }
    assertAeroEvaluationPullRequest(pr, receipt, policy.merge.require_ci, input.waiveCi)
    if (
      pr.state === 'MERGED' &&
      (!pr.mergeCommit?.oid || !(await confirmAeroVerifiedMerge(context, pr.mergeCommit.oid)))
    ) {
      throw new Error('The concurrent external merge is not the original verified integration')
    }
    let commit = pr.state === 'MERGED' ? pr.mergeCommit?.oid : undefined
    if (pr.state !== 'MERGED') {
      if (pr.isDraft) {
        throw new Error('The pull request is still a draft')
      }
      commit = await mergeAeroVerifiedCommit(context, async (sha) => {
        beforeMutation()
        await onPrepared(sha)
      })
      pr = await read()
    }
    if (pr.state !== 'MERGED' || !sameDelivery() || !commit) {
      throw new Error(
        'The verified commit may have been integrated; resume the saved evaluation to reconcile the remote result'
      )
    }
    return { mergeCommit: commit, deliveryChanged: false }
  } catch (error) {
    if (undrafted && !(error instanceof AeroMergeNotReadyError)) {
      const current = await read().catch(() => null)
      if (current?.state === 'OPEN') {
        await gh(['pr', 'ready', number, '--undo']).catch(() => {})
      }
    }
    throw error
  }
}
