import { AeroAutonomyPause, aeroAutonomyRuntime } from '../autonomy/aero-autonomy-runtime'
import { withAeroSpend } from '../autonomy/aero-spend-ledger'
import { watchAeroAutonomyRun } from '../autonomy/aero-autonomy-watch'
import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { userConfigPath } from '../../../cli/aero/aero-nya-judge-config'
import { parseAeroAgentOutcome } from '../../../shared/aero/aero-kanban-outcome'
import { readString } from '../../../shared/aero/aero-kanban-tables'
import { redactAeroStoreTextFor } from '../data-store/aero-data-location'
import { prepareAeroAutopilotRun, copyAeroAutopilotGitIdentity } from './aero-autopilot-run-context'
import {
  aeroAutopilotGitHubCredentialArgs,
  publishAeroAutopilotDraft,
  readAeroAutopilotRemoteRef
} from './aero-autopilot-delivery'
import { resolveAeroAutopilotCommit, runAeroAutopilotGit } from './aero-autopilot-git'
import { assertAeroAutopilotSnapshot, takeAeroAutopilotSnapshot } from './aero-autopilot-snapshot'
import { runAeroAutopilotAgent } from './aero-autopilot-agent'
import { aeroAutopilotJudgeSpend } from './aero-autopilot-judge-spend'
import { verifyAeroAutopilotCandidate } from './aero-autopilot-verify'
import {
  activateAeroAutopilotRun,
  reserveAeroAutopilotStart,
  type AeroRunControl
} from './aero-autopilot-run-control'
export {
  reserveAeroAutopilotStart,
  isAeroAutopilotRunActive,
  stopAeroAutopilotRun,
  stopAllAeroAutopilotRuns
} from './aero-autopilot-run-control'

type RunContext = Awaited<ReturnType<typeof prepareAeroAutopilotRun>>
async function execute(context: RunContext, launcher: string, control: AeroRunControl) {
  const { source, slot, input, base, branch, remote, policy } = context
  const seed = join(slot.directory, 'repository')
  const worktree = join(slot.directory, 'worktree')
  const record: Record<string, unknown> = { ...context.initialReceipt }
  let assertHostIntegrity = async () => {
    await slot.assertOwned()
  }
  const phase = async (state: string) => {
    if (!control.publishing) {
      control.abort.signal.throwIfAborted()
    }
    await assertHostIntegrity()
    await context.assertPolicy()
    if (!control.publishing) {
      await context.autonomy.assertAllowed()
    }
    await context.update(state)
    record.state = state
    await slot.write(record)
  }
  const deadline = setTimeout(
    () => control.abort.abort(new Error('Autopilot time limit reached')),
    input.maxMinutes * 60_000
  )
  try {
    control.abort.signal.throwIfAborted()
    await access(launcher)
    const hostControls = await takeAeroAutopilotSnapshot(source, [
      userConfigPath(),
      join(homedir(), '.gitconfig'),
      launcher,
      slot.lockPath
    ])
    assertHostIntegrity = async () => {
      await slot.assertOwned()
      await assertAeroAutopilotSnapshot(hostControls)
    }
    const sourceBefore = await takeAeroAutopilotSnapshot(source, [
      await context.store.boardPath(context.stem),
      userConfigPath(),
      join(homedir(), '.gitconfig')
    ])
    await runAeroAutopilotGit(source, [
      'clone',
      '--no-local',
      '--no-hardlinks',
      '--no-checkout',
      '--',
      source,
      seed
    ])
    await assertAeroAutopilotSnapshot(sourceBefore)
    await assertHostIntegrity()
    control.abort.signal.throwIfAborted()
    await runAeroAutopilotGit(seed, ['remote', 'remove', 'origin'])
    await runAeroAutopilotGit(seed, [
      ...(await aeroAutopilotGitHubCredentialArgs()),
      'fetch',
      remote.pushUrl,
      base
    ])
    control.abort.signal.throwIfAborted()
    await copyAeroAutopilotGitIdentity(source, seed)
    await runAeroAutopilotGit(seed, ['config', '--local', 'gc.auto', '0'])
    await runAeroAutopilotGit(seed, [
      'config',
      '--local',
      'core.hooksPath',
      process.platform === 'win32' ? 'NUL' : '/dev/null'
    ])
    await runAeroAutopilotGit(seed, ['worktree', 'add', '-b', branch, worktree, base])
    await assertAeroAutopilotSnapshot(sourceBefore)
    await phase('running')
    let assertAgentIntegrity = async () => {}
    const result = await withAeroSpend(
      aeroAutonomyRuntime().dataDirectory,
      { ...context.spendTarget, maxUsd: input.maxBudgetUsd },
      (spend) =>
        runAeroAutopilotAgent({
          source,
          worktree,
          scratch: slot.directory,
          launcher,
          card: context.card,
          branch,
          note: input.note,
          accountEnv: context.autonomy.env,
          maxMinutes: input.maxMinutes,
          maxBudgetUsd: spend.maxUsd,
          signal: control.abort.signal,
          onUsage: (usage) => {
            spend.report({ usd: usage.cost_usd, tokens: usage.tokens })
            Object.assign(record, usage, {
              usage_unknown: usage.cost_usd === undefined || usage.tokens === undefined
            })
          },
          beforeStart: async (paths, attachments) => {
            record.attachments = attachments
            await slot.write(record)
            await context.assertPolicy()
            if (!control.publishing) {
              await context.autonomy.assertAllowed()
            }
            const sourceSnapshot = await takeAeroAutopilotSnapshot(source, [
              await context.store.boardPath(context.stem),
              ...paths,
              userConfigPath(),
              join(homedir(), '.gitconfig'),
              join(slot.directory, 'run.json')
            ])
            const worktreeSnapshot = await takeAeroAutopilotSnapshot(worktree, [], {
              includeWorktreeState: false
            })
            assertAgentIntegrity = async () => {
              await assertAeroAutopilotSnapshot(sourceSnapshot)
              await assertAeroAutopilotSnapshot(worktreeSnapshot)
            }
            spend.started()
          }
        })
    ).finally(() => assertAgentIntegrity())
    record.summary = result.summary
    await phase('verifying')
    const head = await resolveAeroAutopilotCommit(worktree, 'HEAD')
    const verification = await verifyAeroAutopilotCandidate({
      path: worktree,
      sourcePath: source,
      controlPaths: [launcher, slot.lockPath, join(slot.directory, 'run.json')],
      board: context.stem,
      card: input.card,
      branch: 'HEAD',
      base,
      bindings: result.criteria,
      signal: control.abort.signal,
      judgeEnv: context.autonomy.env,
      judgeSpend: aeroAutopilotJudgeSpend(context.spendTarget)
    })
    record.verification = verification
    await assertHostIntegrity()
    await slot.write(record)
    if (
      !verification.verification_passed ||
      !['pass', 'not-applicable'].includes(verification.nya)
    ) {
      throw new Error('Autopilot host verification failed; nothing was published')
    }
    if (
      head !== verification.verified_sha ||
      (await readAeroAutopilotRemoteRef(
        seed,
        remote.pushUrl,
        `refs/heads/${policy.base_branch}`
      )) !== base
    ) {
      throw new Error('The candidate or origin base moved; nothing was published')
    }
    await phase('publishing')
    control.abort.signal.throwIfAborted()
    control.publishing = true
    const publicationControls = await takeAeroAutopilotSnapshot(source, [
      launcher,
      slot.lockPath,
      userConfigPath(),
      join(homedir(), '.gitconfig'),
      await context.store.boardPath(context.stem)
    ])
    const pr = await publishAeroAutopilotDraft({
      root: seed,
      scratch: slot.directory,
      ...remote,
      branch,
      baseBranch: policy.base_branch,
      baseSha: base,
      sha: head,
      title: readString(context.card, 'title'),
      summary: result.summary,
      fullyProven: verification.fully_proven,
      onPublished: async (event) => {
        Object.assign(record, event)
        await slot.write(record)
      }
    })
    await assertHostIntegrity()
    await assertAeroAutopilotSnapshot(publicationControls)
    record.pr = pr
    await slot.write(record)
    const outcome = parseAeroAgentOutcome({
      cost_usd: record.cost_usd,
      tokens: record.tokens,
      status: 'completed',
      summary: result.summary,
      pr,
      branch,
      criteria: {
        pass: verification.criteria_proof.filter((proof) => proof.status === 'proven').length,
        fail: verification.criteria_proof.filter((proof) => proof.status !== 'proven').length
      },
      evidence: verification.gaps,
      verified_sha: head,
      base_sha: base,
      base_branch: policy.base_branch,
      policy_text: context.policyText,
      fully_proven: verification.fully_proven,
      criteria_proof: verification.criteria_proof.map((proof) => ({ ...proof, text: '' }))
    })
    await context.update('review', '', pr, true, outcome)
    record.state = 'review'
  } catch (error) {
    // Publishing ignores the signal, so an abort during it did not cause this failure.
    const aborted = control.abort.signal.aborted && !control.publishing
    const failure = aborted ? control.abort.signal.reason : error
    const reason = await redactAeroStoreTextFor(
      source,
      failure instanceof Error ? failure.message : String(failure)
    )
    const state =
      failure instanceof AeroAutonomyPause ? failure.state : aborted ? 'stopped' : 'failed'
    record.state = state
    record.reason = reason
    await context
      .update(state, reason, typeof record.pr === 'string' ? record.pr : '', false)
      .catch(() => {})
  } finally {
    clearTimeout(deadline)
    record.finished_at = new Date().toISOString()
    try {
      await slot.write(record)
    } finally {
      try {
        await slot.cleanupCode()
      } finally {
        await slot.release()
      }
    }
  }
}

export async function startAeroAutopilotRun(
  given: unknown,
  authorize: (path: string) => Promise<string>,
  dataDirectory: string,
  launcher: string
) {
  const release = reserveAeroAutopilotStart()
  let context: RunContext
  try {
    context = await prepareAeroAutopilotRun(given, authorize, dataDirectory)
  } finally {
    release()
  }
  const control: AeroRunControl = { abort: new AbortController(), publishing: false }
  const releaseActive = activateAeroAutopilotRun(
    context.source,
    context.stem,
    context.input.card,
    control
  )
  const dispose = await watchAeroAutonomyRun(context.autonomy, control)
  const completed = execute(context, launcher, control).finally(() => {
    dispose()
    releaseActive()
  })
  void completed.catch((error: unknown) => {
    console.error('[aero] Autopilot run finalization failed', error)
  })
  return { id: context.slot.id, completed }
}
