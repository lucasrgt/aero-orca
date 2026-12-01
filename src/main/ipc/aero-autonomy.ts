import { ipcMain } from 'electron'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import type { Store } from '../persistence/loading-store/store'
import { resolveAuthorizedPath } from './filesystem/access/filesystem-auth'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import {
  AeroAutonomyMutation,
  aeroAutonomyRepoKey,
  mutateAeroAutonomyControl
} from '../aero/autonomy/aero-autonomy-store'
import {
  aeroAutonomyRuntime,
  currentAeroAutonomyControl,
  setAeroAutonomyEmergencyStop
} from '../aero/autonomy/aero-autonomy-runtime'
import {
  aeroClaudeWeeklyReading,
  aeroAutonomyWindow,
  decideAeroAutonomyStart
} from '../../shared/aero/aero-autonomy-control'
import { currentAeroClaudeBinding } from '../aero/autonomy/aero-claude-binding'
import type { AeroAutonomyReading } from '../../shared/aero/aero-autonomy-control'
import { stopAllAeroAutopilotRuns } from '../aero/autopilot/aero-autopilot-run'
import { readGuardedFile } from '../aero/aero-workspace-files'
import { parseAeroAutopilotPolicy } from '../../shared/aero/aero-autopilot-policy'
import type { AeroAutonomySnapshot } from '../../shared/aero/aero-autonomy-panel'

const path = z.string().refine(isAbsolute).optional()
export function registerAeroAutonomyHandlers(store: Store): void {
  const source = async (requested?: string) =>
    requested === undefined
      ? ''
      : resolveAuthorizedPath(
          await resolveAeroKanbanRoot(await resolveAuthorizedPath(requested, store)),
          store
        )
  const snapshot = async (root: string, refresh = false): Promise<AeroAutonomySnapshot> => {
    const runtime = aeroAutonomyRuntime(),
      control = await currentAeroAutonomyControl()
    if (refresh) {
      runtime.rateLimits.requestUsageReading('claude', { notWithinMs: 60_000 })
    }
    const limits = await runtime.rateLimits.getState()
    let reading: AeroAutonomyReading
    try {
      const current = await currentAeroClaudeBinding(runtime.rateLimits)
      current.assertReading(limits.claude)
      const expected =
        current.binding.route === 'account' && current.binding.accountId
          ? current.binding.accountId
          : { key: current.binding.key, system: true as const }
      reading = aeroClaudeWeeklyReading(limits.claude, Date.now(), expected)
    } catch (error) {
      reading = { known: false, reason: error instanceof Error ? error.message : String(error) }
    }
    const policy = root
      ? await readGuardedFile(root, join(root, '.aerofortress', 'autopilot.toml'))
      : { status: 'missing' }
    const level =
      policy.status === 'read' && 'text' in policy
        ? parseAeroAutopilotPolicy(String(policy.text)).level
        : 'off'
    const key = aeroAutonomyRepoKey(root)
    const now = Date.now()
    const pace = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(now)
      date.setDate(date.getDate() + index)
      date.setHours(22, 0, 0, 0)
      const at = date.getTime()
      return { at, ceiling: aeroAutonomyWindow(control, reading, at).ceiling }
    })
    return {
      pace,
      control,
      reading,
      grant: control.grants[key] ?? 'off',
      decision: decideAeroAutonomyStart({
        control,
        reading,
        repoKey: key,
        policyLevel: level,
        cardCap: 'pr',
        now: Date.now()
      })
    }
  }
  ipcMain.handle('aeroAutonomy:get', async (_event, given: unknown) => {
    const input = z.strictObject({ path, refresh: z.boolean().optional() }).parse(given)
    return snapshot(await source(input.path), input.refresh)
  })
  ipcMain.handle('aeroAutonomy:change', async (_event, given: unknown) => {
    const input = z.strictObject({ path, change: AeroAutonomyMutation }).parse(given)
    const root = await source(input.path)
    if (input.change.action === 'grant' && !root) {
      throw new Error('Choose a project before changing its personal grant')
    }
    if (input.change.action === 'stop' && input.change.engaged) {
      setAeroAutonomyEmergencyStop(true)
      stopAllAeroAutopilotRuns()
    }
    const quota =
      input.change.action === 'work-block' && input.change.until !== null
        ? (await snapshot(root)).reading
        : undefined
    if (quota && !quota.known) {
      throw new Error(quota.reason)
    }
    await mutateAeroAutonomyControl(
      aeroAutonomyRuntime().dataDirectory,
      root,
      input.change,
      quota?.known ? { accountId: quota.accountId, resetsAt: quota.resetsAt } : undefined
    )
    if (input.change.action === 'stop' && !input.change.engaged) {
      setAeroAutonomyEmergencyStop(false)
    }
    return snapshot(root)
  })
}
