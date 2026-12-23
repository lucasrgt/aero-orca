import { z } from 'zod'
import { runProcess } from '@orca/process-host'
import { missingAeroRequiredChecks } from '../../../shared/aero/aero-autopilot-auto-merge'
import { resolveCliCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'

/** GitHub could not be asked; it says nothing about the delivery. */
export class AeroGitHubUnavailableError extends Error {}
/** GitHub has not finished deciding whether the pull request can be merged. */
export class AeroMergeNotReadyError extends Error {}

const PullRequest = z.object({
  url: z.string(),
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
  isDraft: z.boolean(),
  headRefOid: z.string(),
  headRefName: z.string(),
  baseRefOid: z.string(),
  baseRefName: z.string(),
  mergeable: z.string(),
  mergeStateStatus: z.string(),
  mergeCommit: z.object({ oid: z.string() }).nullable(),
  statusCheckRollup: z
    .array(
      z.object({
        name: z.string().optional(),
        workflowName: z.string().optional(),
        context: z.string().optional(),
        status: z.string().optional(),
        conclusion: z.string().optional(),
        state: z.string().optional()
      })
    )
    .nullable(),
  reviews: z
    .array(z.object({ author: z.object({ login: z.string() }).nullish(), state: z.string() }))
    .nullish()
})
export type AeroEvaluationPullRequest = z.infer<typeof PullRequest>
export async function aeroEvaluationGitHub(
  root: string,
  repository: string,
  args: string[],
  {
    maxOutputBytes,
    input
  }: {
    /** For an answer that may be long; one that is cut then says so. */
    maxOutputBytes?: number
    input?: string
  } = {}
): Promise<string> {
  const result = await runProcess({
    program: await resolveCliCommandAsync('gh'),
    args: [...args, '--repo', `github.com/${repository}`],
    cwd: root,
    ...(input === undefined ? {} : { input }),
    env: { ...process.env, GH_PROMPT_DISABLED: '1' },
    timeoutMs: 120_000,
    maxOutputBytes: maxOutputBytes ?? 1024 * 1024,
    killOnOutputLimit: true
  })
  if (maxOutputBytes !== undefined && result.outputTruncated && !result.timedOut) {
    throw new AeroGitHubUnavailableError(
      `GitHub answered more than ${maxOutputBytes / 1024 / 1024} MB, so its answer was cut and not used`
    )
  }
  if (result.code !== 0 || result.timedOut || result.outputTruncated) {
    throw new AeroGitHubUnavailableError(
      `GitHub evaluation failed: ${result.timedOut ? 'timeout' : result.stderr.slice(-2000)}`
    )
  }
  return result.stdout.trim()
}
export async function readAeroEvaluationPullRequest(
  root: string,
  repository: string,
  number: string
) {
  return PullRequest.parse(
    JSON.parse(
      await aeroEvaluationGitHub(root, repository, [
        'pr',
        'view',
        number,
        '--json',
        'url,state,isDraft,headRefOid,headRefName,baseRefOid,baseRefName,mergeable,mergeStateStatus,mergeCommit,statusCheckRollup,reviews'
      ])
    )
  )
}
/** A reviewer's last verdict asks for changes; a later comment does not withdraw it. */
export function aeroEvaluationChangesRequested(pr: AeroEvaluationPullRequest): boolean {
  const verdicts = new Map<string, string>()
  for (const review of pr.reviews ?? []) {
    if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)) {
      verdicts.set(review.author?.login ?? '', review.state)
    }
  }
  return [...verdicts.values()].includes('CHANGES_REQUESTED')
}

/** Every reported check is finished, none failed and at least one ran and passed. */
export function aeroEvaluationChecksPassed(pr: AeroEvaluationPullRequest): boolean {
  const checks = pr.statusCheckRollup ?? []
  return (
    checks.some((check) => (check.state ?? check.conclusion) === 'SUCCESS') &&
    checks.every((check) =>
      check.state
        ? check.state === 'SUCCESS'
        : check.status === 'COMPLETED' &&
          ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(check.conclusion ?? '')
    )
  )
}
export function assertAeroEvaluationPullRequest(
  pr: AeroEvaluationPullRequest,
  receipt: {
    pr: string
    branch: string
    base_sha: string
    base_branch: string
    verification: { verified_sha: string }
  },
  rule: { require_ci: boolean; required_checks: readonly string[] },
  waiveCi: boolean
) {
  if (
    pr.url !== receipt.pr ||
    pr.headRefOid !== receipt.verification.verified_sha ||
    pr.headRefName !== receipt.branch ||
    pr.baseRefName !== receipt.base_branch
  ) {
    throw new Error('The pull request no longer matches the host-verified delivery')
  }
  if (pr.state === 'MERGED') {
    return
  }
  if (pr.state !== 'OPEN' || pr.baseRefOid !== receipt.base_sha) {
    throw new Error('The pull request or its base changed; run fresh verification before merging')
  }
  if (!waiveCi) {
    const missing = missingAeroRequiredChecks(pr.statusCheckRollup ?? [], rule.required_checks)
    if (missing.length > 0) {
      throw new Error(`The policy requires checks that have not passed: ${missing.join(', ')}`)
    }
    if (rule.require_ci && !aeroEvaluationChecksPassed(pr)) {
      throw new Error(
        'CI has no completed passing proof; explicitly approve local proof with a comment to waive CI'
      )
    }
  }
  if (!pr.isDraft && (pr.mergeable !== 'MERGEABLE' || pr.mergeStateStatus !== 'CLEAN')) {
    const reason = 'GitHub has not confirmed a clean, mergeable pull request'
    throw [pr.mergeable, pr.mergeStateStatus].includes('UNKNOWN')
      ? new AeroMergeNotReadyError(reason)
      : new Error(reason)
  }
}

export async function assertAeroMergeBranchUnprotected(
  root: string,
  repository: string,
  base: string
): Promise<void> {
  const program = await resolveCliCommandAsync('gh')
  const read = async (endpoint: string): Promise<unknown> => {
    const result = await runProcess({
      program,
      args: ['api', '--hostname', 'github.com', endpoint],
      cwd: root,
      env: { ...process.env, GH_PROMPT_DISABLED: '1' },
      timeoutMs: 60_000,
      maxOutputBytes: 1024 * 1024,
      killOnOutputLimit: true
    })
    if (result.code !== 0 || result.timedOut || result.outputTruncated) {
      throw new AeroGitHubUnavailableError(
        'GitHub branch protection could not be verified; the merge was refused'
      )
    }
    return JSON.parse(result.stdout)
  }
  const prefix = `repos/${repository}`
  const [branch, rules] = await Promise.all([
    read(`${prefix}/branches/${encodeURIComponent(base)}`),
    read(`${prefix}/rules/branches/${encodeURIComponent(base)}`)
  ])
  if (
    z.object({ protected: z.boolean() }).parse(branch).protected ||
    z.array(z.unknown()).parse(rules).length > 0
  ) {
    throw new Error(
      'This branch is protected; use the repository review workflow instead of direct verified-base delivery'
    )
  }
}

/** Takes a verified delivery out of draft, so that the checks that skip drafts run on it. */
export async function markAeroPullRequestReady(
  root: string,
  repository: string,
  number: string,
  base: string
): Promise<void> {
  await assertAeroMergeBranchUnprotected(root, repository, base)
  await aeroEvaluationGitHub(root, repository, ['pr', 'ready', number])
}
