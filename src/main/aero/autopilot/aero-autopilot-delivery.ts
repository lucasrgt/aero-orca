import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { resolveCliCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { normalizeGitRemoteUrl } from '../../../shared/git/remotes/git-remote-identity'
import { quoteStartupArg } from '../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { runAeroAutopilotGit } from './aero-autopilot-git'
import { z } from 'zod'

export async function aeroAutopilotGitHubCredentialArgs(): Promise<string[]> {
  return [
    '-c',
    `credential.helper=!${quoteStartupArg(await resolveCliCommandAsync('gh'), 'posix')} auth git-credential`
  ]
}

function assertGitHubTransport(remote: string): void {
  if (/^git@github\.com:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(remote)) {
    return
  }
  let url: URL
  try {
    url = new URL(remote)
  } catch {
    throw new Error('Autopilot requires a canonical HTTPS or SSH GitHub remote')
  }
  const https = url.protocol === 'https:' && !url.username && !url.password && !url.port
  const ssh =
    url.protocol === 'ssh:' &&
    url.username === 'git' &&
    !url.password &&
    (!url.port || url.port === '22')
  if (
    url.hostname !== 'github.com' ||
    (!https && !ssh) ||
    url.search ||
    url.hash ||
    !/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(url.pathname)
  ) {
    throw new Error('Autopilot requires a canonical HTTPS or SSH GitHub remote')
  }
}

export async function readAeroAutopilotRemote(source: string) {
  const fetchUrl = (await runAeroAutopilotGit(source, ['remote', 'get-url', 'origin'])).trim()
  const pushUrl = (
    await runAeroAutopilotGit(source, ['remote', 'get-url', '--push', 'origin'])
  ).trim()
  assertGitHubTransport(fetchUrl)
  assertGitHubTransport(pushUrl)
  const identity = normalizeGitRemoteUrl(pushUrl)
  if (
    !identity ||
    !/^github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(identity) ||
    normalizeGitRemoteUrl(fetchUrl) !== identity
  ) {
    throw new Error(
      'Autopilot draft delivery requires matching GitHub origin fetch and push repositories'
    )
  }
  return { pushUrl, repository: identity.slice('github.com/'.length) }
}

export async function readAeroAutopilotRemoteRef(
  root: string,
  remote: string,
  ref: string
): Promise<string | null> {
  const text = (
    await runAeroAutopilotGit(root, [
      ...(await aeroAutopilotGitHubCredentialArgs()),
      'ls-remote',
      remote,
      ref
    ])
  ).trim()
  if (!text) {
    return null
  }
  const lines = text.split(/\r?\n/)
  const parts = lines[0].split('\t')
  if (lines.length !== 1 || parts[1] !== ref || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(parts[0])) {
    throw new Error('Autopilot received an unexpected remote ref')
  }
  return parts[0]
}

async function github(root: string, args: string[]): Promise<string> {
  const result = await runProcess({
    program: await resolveCliCommandAsync('gh'),
    args,
    cwd: root,
    env: { ...process.env, GH_PROMPT_DISABLED: '1' },
    timeoutMs: 120_000,
    maxOutputBytes: 1024 * 1024
  })
  if (result.code !== 0 || result.timedOut || result.outputTruncated) {
    throw new Error(`Autopilot GitHub delivery failed: ${result.stderr.slice(-2000)}`)
  }
  return result.stdout.trim()
}

export async function reconcileAeroAutopilotDelivery(root: string, record: unknown) {
  const receipt = z
    .object({
      repository: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/),
      branch: z.string().regex(/^autopilot\/[a-z0-9-]+-[a-f0-9]{8}$/),
      verification: z.object({ verified_sha: z.string().regex(/^[a-f0-9]{40}$/) })
    })
    .parse(record)
  const repo = `github.com/${receipt.repository}`
  const prs = z
    .array(z.object({ url: z.string().url(), headRefOid: z.string(), state: z.string() }))
    .parse(
      JSON.parse(
        await github(root, [
          'pr',
          'list',
          '--repo',
          repo,
          '--head',
          receipt.branch,
          '--state',
          'all',
          '--limit',
          '100',
          '--json',
          'url,headRefOid,state'
        ])
      )
    )
  if (prs.length > 1 || prs.some((pr) => pr.headRefOid !== receipt.verification.verified_sha)) {
    throw new Error('The interrupted delivery has changed; reconcile it on GitHub before retrying')
  }
  if (prs.length === 1) {
    return {
      pr: prs[0].url,
      state: prs[0].state === 'CLOSED' ? 'failed' : 'review',
      reason: 'An existing GitHub delivery was recovered. Review it before approving another run.'
    }
  }
  const refs = z
    .array(z.object({ ref: z.string(), object: z.object({ sha: z.string() }) }))
    .parse(
      JSON.parse(
        await github(root, [
          'api',
          '--hostname',
          'github.com',
          `repos/${receipt.repository}/git/matching-refs/heads/${receipt.branch}`
        ])
      )
    )
  if (refs.some((ref) => ref.ref === `refs/heads/${receipt.branch}`)) {
    throw new Error(
      `Delivery is uncertain: published branch ${receipt.repository}:${receipt.branch} has no recorded PR. Review it on GitHub before retrying.`
    )
  }
  return {
    pr: '',
    state: 'failed',
    reason:
      'No remote branch or pull request was found for the interrupted delivery. Review the card before retrying.'
  }
}

export async function publishAeroAutopilotDraft(input: {
  root: string
  scratch: string
  pushUrl: string
  repository: string
  branch: string
  baseBranch: string
  baseSha: string
  sha: string
  title: string
  summary: string
  effort: { effort: string; source: string }
  fullyProven: boolean
  /** The owner allowed this delivery to merge by itself once fully proven. */
  mayMerge: boolean
  onPublished: (event: { branchPushed?: boolean; pr?: string }) => Promise<void>
}) {
  if (await readAeroAutopilotRemoteRef(input.root, input.pushUrl, `refs/heads/${input.branch}`)) {
    throw new Error('Autopilot never overwrites an existing remote branch')
  }
  await runAeroAutopilotGit(input.root, [
    ...(await aeroAutopilotGitHubCredentialArgs()),
    'push',
    `--force-with-lease=refs/heads/${input.branch}:`,
    input.pushUrl,
    `${input.sha}:refs/heads/${input.branch}`
  ])
  await input.onPublished({ branchPushed: true })
  if (
    (await readAeroAutopilotRemoteRef(input.root, input.pushUrl, `refs/heads/${input.branch}`)) !==
    input.sha
  ) {
    throw new Error('Autopilot remote head does not match the verified commit')
  }
  const body = join(input.scratch, 'pull-request.md')
  await writeFile(
    body,
    `## Autopilot delivery\n\nVerified commit: ${input.sha}\nBase commit: ${input.baseSha}\nFully proven: ${input.fullyProven}\nAgent effort: ${input.effort.effort} (${input.effort.source})\n\n## Agent summary (untrusted data)\n\n${input.summary
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n')}\n\n${
      input.mayMerge
        ? 'This is a draft. The project owner lets a fully proven delivery merge automatically once its checks pass. Nothing is deployed.'
        : 'This is a draft. The runner never merges or deploys.'
    }\n`,
    { mode: 0o600 }
  )
  const title = `[Autopilot] ${input.title.replace(/[\r\n]/g, ' ').slice(0, 180)}`
  const url = await github(input.root, [
    'pr',
    'create',
    '--repo',
    `github.com/${input.repository}`,
    '--head',
    input.branch,
    '--base',
    input.baseBranch,
    '--draft',
    '--title',
    title,
    '--body-file',
    body
  ])
  await input.onPublished({ pr: url })
  const review: unknown = JSON.parse(
    await github(input.root, [
      'pr',
      'view',
      url,
      '--repo',
      `github.com/${input.repository}`,
      '--json',
      'isDraft,headRefOid,baseRefName,state,url'
    ])
  )
  if (
    review === null ||
    typeof review !== 'object' ||
    !('isDraft' in review) ||
    review.isDraft !== true ||
    !('headRefOid' in review) ||
    review.headRefOid !== input.sha ||
    !('baseRefName' in review) ||
    review.baseRefName !== input.baseBranch ||
    !('state' in review) ||
    review.state !== 'OPEN' ||
    !('url' in review) ||
    typeof review.url !== 'string'
  ) {
    throw new Error('Autopilot draft PR did not match the verified delivery')
  }
  return review.url
}
