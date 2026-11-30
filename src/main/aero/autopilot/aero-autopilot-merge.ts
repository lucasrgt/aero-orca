import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runAeroAutopilotGit } from './aero-autopilot-git'
import { aeroAutopilotGitHubCredentialArgs } from './aero-autopilot-delivery'
import { copyAeroAutopilotGitIdentity } from './aero-autopilot-run-context'
import type { AeroAutopilotEvaluationContext } from './aero-autopilot-evaluation-context'

export type AeroVerifiedMergeContext = Pick<
  AeroAutopilotEvaluationContext,
  'source' | 'assertCurrent'
> & {
  receipt: Pick<AeroAutopilotEvaluationContext['receipt'], 'base_sha' | 'base_branch' | 'pr'> & {
    verification: { verified_sha: string }
  }
  remote: { pushUrl: string }
  policy: { merge: { strategy: string } }
}

export async function mergeAeroVerifiedCommit(
  context: AeroVerifiedMergeContext,
  beforePush: (sha: string) => Promise<void>
): Promise<string> {
  if (context.policy.merge.strategy !== 'merge') {
    throw new Error(
      'Atomic verified-base delivery supports merge commits only; squash and rebase require a different verified proof'
    )
  }
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'aero-merge-'))),
    repository = join(parent, 'repository')
  try {
    const { source, receipt } = context
    await runAeroAutopilotGit(source, ['init', repository])
    await runAeroAutopilotGit(repository, [
      ...(await aeroAutopilotGitHubCredentialArgs()),
      'fetch',
      '--no-tags',
      context.remote.pushUrl,
      receipt.base_sha,
      receipt.verification.verified_sha
    ])
    await copyAeroAutopilotGitIdentity(source, repository)
    await runAeroAutopilotGit(repository, [
      'merge-base',
      '--is-ancestor',
      receipt.base_sha,
      receipt.verification.verified_sha
    ])
    const tree = (
      await runAeroAutopilotGit(repository, [
        'rev-parse',
        `${receipt.verification.verified_sha}^{tree}`
      ])
    ).trim()
    const commit = (
      await runAeroAutopilotGit(repository, [
        'commit-tree',
        tree,
        '-p',
        receipt.base_sha,
        '-p',
        receipt.verification.verified_sha,
        '-m',
        `Merge verified Autopilot delivery ${receipt.pr}`
      ])
    ).trim()
    if (!/^[a-f0-9]{40}$/.test(commit)) {
      throw new Error('Git did not return a full merge commit')
    }
    await context.assertCurrent()
    await beforePush(commit)
    await runAeroAutopilotGit(repository, [
      ...(await aeroAutopilotGitHubCredentialArgs()),
      'push',
      `--force-with-lease=refs/heads/${receipt.base_branch}:${receipt.base_sha}`,
      context.remote.pushUrl,
      `${commit}:refs/heads/${receipt.base_branch}`
    ])
    return commit
  } finally {
    await removePrivateMerge(parent, repository)
  }
}

export class AeroUnappliedMergeError extends Error {}

export async function confirmAeroVerifiedMerge(
  context: AeroAutopilotEvaluationContext,
  commit: string
): Promise<boolean> {
  if (!/^[a-f0-9]{40}$/.test(commit)) {
    throw new Error('Invalid saved merge commit')
  }
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'aero-merge-reconcile-'))),
    repository = join(parent, 'repository')
  try {
    await runAeroAutopilotGit(context.source, ['init', repository])
    const current = (
      await runAeroAutopilotGit(repository, [
        ...(await aeroAutopilotGitHubCredentialArgs()),
        'ls-remote',
        context.remote.pushUrl,
        `refs/heads/${context.receipt.base_branch}`
      ])
    )
      .trim()
      .split('\t')[0]
    if (!/^[a-f0-9]{40}$/.test(current)) {
      throw new Error('The remote base could not be resolved')
    }
    await runAeroAutopilotGit(repository, [
      ...(await aeroAutopilotGitHubCredentialArgs()),
      'fetch',
      '--no-tags',
      context.remote.pushUrl,
      current
    ])
    const object = (
      await runAeroAutopilotGit(repository, ['cat-file', '--batch-check'], `${commit}\n`)
    ).trim()
    if (object === `${commit} missing`) {
      if (current !== context.receipt.base_sha) {
        throw new AeroUnappliedMergeError(
          'The base advanced without the prepared merge; choose a new evaluation after reviewing the delivery'
        )
      }
      throw new AeroUnappliedMergeError(
        'The prepared merge is absent from the confirmed remote base; review the delivery and choose a new evaluation'
      )
    }
    if (!object.startsWith(`${commit} commit `)) {
      throw new Error('The saved merge is not a commit')
    }
    const base = (await runAeroAutopilotGit(repository, ['rev-parse', `${commit}^1`])).trim()
    const head = (await runAeroAutopilotGit(repository, ['rev-parse', `${commit}^2`])).trim()
    const tree = (await runAeroAutopilotGit(repository, ['rev-parse', `${commit}^{tree}`])).trim()
    const expectedTree = (
      await runAeroAutopilotGit(repository, [
        'rev-parse',
        `${context.receipt.verification.verified_sha}^{tree}`
      ])
    ).trim()
    if (
      base !== context.receipt.base_sha ||
      head !== context.receipt.verification.verified_sha ||
      tree !== expectedTree
    ) {
      throw new Error('The saved merge does not contain the original verified tree and parents')
    }
    return (
      (await runAeroAutopilotGit(repository, ['merge-base', commit, current])).trim() === commit
    )
  } finally {
    await removePrivateMerge(parent, repository)
  }
}

async function removePrivateMerge(parent: string, repository: string): Promise<void> {
  if ((await realpath(parent)) !== parent || repository !== join(parent, 'repository')) {
    throw new Error('Merge cleanup refused a changed private directory')
  }
  const target = await realpath(repository).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  })
  if (target !== null) {
    if (target !== repository) {
      throw new Error('Merge cleanup refused a changed private repository')
    }
    await rm(target, { recursive: true, force: true })
  }
  if ((await realpath(parent)) !== parent) {
    throw new Error('Merge cleanup refused a changed temporary parent')
  }
  await rm(parent, { recursive: true, force: true })
}
