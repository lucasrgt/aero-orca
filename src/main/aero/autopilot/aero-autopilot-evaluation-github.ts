import { z } from 'zod'
import { runProcess } from '@orca/process-host'
import { resolveCliCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'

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
        status: z.string().optional(),
        conclusion: z.string().optional(),
        state: z.string().optional()
      })
    )
    .nullable()
})
export type AeroEvaluationPullRequest = z.infer<typeof PullRequest>
export async function aeroEvaluationGitHub(
  root: string,
  repository: string,
  args: string[]
): Promise<string> {
  const result = await runProcess({
    program: await resolveCliCommandAsync('gh'),
    args: [...args, '--repo', `github.com/${repository}`],
    cwd: root,
    env: { ...process.env, GH_PROMPT_DISABLED: '1' },
    timeoutMs: 120_000,
    maxOutputBytes: 1024 * 1024,
    killOnOutputLimit: true
  })
  if (result.code !== 0 || result.timedOut || result.outputTruncated) {
    throw new Error(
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
        'url,state,isDraft,headRefOid,headRefName,baseRefOid,baseRefName,mergeable,mergeStateStatus,mergeCommit,statusCheckRollup'
      ])
    )
  )
}
/** Every reported check is completed and passing; no check at all is not proof. */
export function aeroEvaluationChecksPassed(pr: AeroEvaluationPullRequest): boolean {
  const checks = pr.statusCheckRollup ?? []
  return (
    checks.length > 0 &&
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
  requireCi: boolean,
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
  if (requireCi && !waiveCi) {
    if (!aeroEvaluationChecksPassed(pr)) {
      throw new Error(
        'CI has no completed passing proof; explicitly approve local proof with a comment to waive CI'
      )
    }
  }
  if (!pr.isDraft && (pr.mergeable !== 'MERGEABLE' || pr.mergeStateStatus !== 'CLEAN')) {
    throw new Error('GitHub has not confirmed a clean, mergeable pull request')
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
      throw new Error('GitHub branch protection could not be verified; the merge was refused')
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
