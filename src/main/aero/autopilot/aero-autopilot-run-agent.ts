import { homedir } from 'node:os'
import { join } from 'node:path'
import { userConfigPath } from '../../../cli/aero/aero-nya-judge-config'
import type { AeroRunEffort } from '../../../shared/aero/aero-autopilot-effort'
import type { AeroAuthorityGuard } from '../autonomy/aero-authority-guard'
import { withAeroSpend } from '../autonomy/aero-spend-ledger'
import { runAeroAutopilotAgent } from './aero-autopilot-agent'
import type { prepareAeroAutopilotRun } from './aero-autopilot-run-context'
import { assertAeroAutopilotSnapshot, takeAeroAutopilotSnapshot } from './aero-autopilot-snapshot'

/** The run's agent inside the dollar budgets, with verification's money set aside before it starts. */
export async function runAeroAutopilotRunAgent({
  context,
  record,
  worktree,
  launcher,
  authority,
  effort,
  signal,
  endsAt
}: {
  context: Awaited<ReturnType<typeof prepareAeroAutopilotRun>>
  record: Record<string, unknown>
  worktree: string
  launcher: string
  authority: AeroAuthorityGuard
  effort: AeroRunEffort
  signal: AbortSignal
  endsAt: number
}) {
  const { source, slot, input } = context
  let assertAgentIntegrity = async () => {}
  await context.judgeMoney.setAside()
  return withAeroSpend(
    context.dataDirectory,
    { ...context.spendTarget, maxUsd: input.maxBudgetUsd },
    (spend) =>
      runAeroAutopilotAgent({
        source,
        worktree,
        scratch: slot.directory,
        launcher,
        card: context.card,
        branch: context.branch,
        note: input.note,
        accountEnv: context.autonomy.env,
        maxMinutes: input.maxMinutes,
        maxBudgetUsd: spend.maxUsd,
        effort,
        signal,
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
          await context.autonomy.assertAllowed()
          const hashes = attachments.map((file) => file.sha256)
          await context.automatic?.assertSpend((endsAt - Date.now()) / 60_000, hashes)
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
  ).finally(async () => {
    await authority.assertIntact()
    await assertAgentIntegrity()
  })
}
