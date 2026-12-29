import { app, ipcMain } from 'electron'
import { z } from 'zod'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import { aeroKanbanLanguage } from '../../shared/aero/aero-kanban-translation'
import type { AeroPhoneState } from '../../shared/aero/aero-phone'
import type { Automation } from '../../shared/automations/automation-definition'
import { getAutomationRunRepoId } from '../../shared/automations/history/automation-run-identity'
import { AERO_QUOTA_ALERT_OFF } from '../../shared/aero/aero-quota-alerts'
import { aeroQuotaReadings, type AeroQuotaReading } from '../../shared/aero/aero-quota-readings'
import { getRepoExecutionHostId } from '../../shared/execution-host/execution-host'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { FLOATING_TERMINAL_WORKTREE_ID } from '#shared/workspace/identity/floating-workspace-id'
import { retriageAnsweredAeroKanbanCard } from '../aero/aero-kanban-triage'
import {
  aeroAutonomyRuntime,
  currentAeroAutonomyControl,
  setAeroAutonomyEmergencyStop
} from '../aero/autonomy/aero-autonomy-runtime'
import { onAeroAutonomyControlChange } from '../aero/autonomy/aero-autonomy-control-signal'
import { mutateAeroAutonomyControl } from '../aero/autonomy/aero-autonomy-store'
import { createAeroInboxNotices } from '../aero/inbox/aero-inbox-notices'
import { listAeroInbox } from '../aero/inbox/aero-inbox-store'
import {
  readAeroPhoneChoice,
  saveAeroPhoneChoice,
  type AeroPhoneChoice
} from '../aero/phone/aero-phone-choice'
import type { AeroPhoneProject } from '../aero/phone/aero-phone-decisions'
import { createAeroPhoneDesk } from '../aero/phone/aero-phone-desk'
import { passWithoutAeroPhoneChoice, setAeroPhoneGate } from '../aero/phone/aero-phone-gate'
import { mainI18n } from '../i18n/main-i18n'
import type { Store } from '../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { aeroDecisionServices } from './aero-decisions'
import { answerFromAeroProject, isAeroStopped } from './aero-phone-ask'
import { aeroQuotaThresholds } from './aero-quota-alerts'
import { assertAeroTrustedSender } from './aero-trusted-sender'
import { resolveAuthorizedPath } from '../filesystem/access/filesystem-auth'

const LOOK_MS = 60_000
const MAX_LOOK_MS = 15 * 60_000
/** Finding a board's root runs git, and boards rarely move. */
const PROJECTS_MS = 10 * 60_000
/** As often as Orca reads usage while its window is in use. */
const USAGE_MS = 15 * 60_000
const ALL_WORKSPACES = 10_000

const ChooseInput = lazyZodSchema(() => z.string().min(1).max(64).nullable())

let chosen: AeroPhoneChoice | null = null
let desk: ReturnType<typeof createAeroPhoneDesk> | null = null
/** Reads the saved choice and starts its bot, for a note that comes right after the app starts. */
let ready = async (): Promise<void> => {}

/** New notes from agents, also sent to the phone while it is on. */
export const aeroPhoneNotices = createAeroInboxNotices(
  ({ title, body }) => void desk?.note(title, body).catch(() => undefined),
  async () => {
    await ready().catch(() => undefined)
    return chosen !== null
  }
)

/** Aero's decisions, automations and Stop, in the owner's private chat with a connected Telegram bot. */
export function registerAeroPhoneHandlers(store: Store, runtime: OrcaRuntimeService): void {
  const authorize = (path: string) => resolveAuthorizedPath(path, store)
  let projects: { key: string; until: number; found: AeroPhoneProject[] } | null = null

  async function listProjects(): Promise<AeroPhoneProject[]> {
    const repos = store.getRepos().filter((repo) => getRepoExecutionHostId(repo) === 'local')
    const key = JSON.stringify(repos.map(({ path, displayName }) => [path, displayName]))
    if (projects?.key === key && projects.until > Date.now()) {
      return projects.found
    }
    const found = new Map<string, AeroPhoneProject>()
    for (const repo of repos) {
      const root = await authorize(repo.path)
        .then(resolveAeroKanbanRoot)
        .then(authorize)
        .catch(() => null)
      if (root && !found.has(root)) {
        found.set(root, { root, name: repo.displayName })
      }
    }
    projects = { key, until: Date.now() + PROJECTS_MS, found: [...found.values()] }
    return projects.found
  }

  /** Away from the computer nothing else reads usage, so the alerts ask for it themselves. */
  async function readQuota(): Promise<AeroQuotaReading[] | null> {
    const thresholds = aeroQuotaThresholds()
    if (!thresholds) {
      return null
    }
    const { rateLimits } = aeroAutonomyRuntime()
    const state = await rateLimits.getState()
    const wanted = Math.min(thresholds.session, thresholds.weekly) < AERO_QUOTA_ALERT_OFF
    for (const provider of ['claude', 'codex'] as const) {
      // Not by its windows: a failed read drops them, and nothing is read yet after a hidden start.
      if (wanted && state[provider]?.status !== 'unavailable') {
        rateLimits.requestUsageReading(provider, { notWithinMs: USAGE_MS })
      }
    }
    return aeroQuotaReadings(state, thresholds, Date.now())
  }

  /** Off as well once the bot is disconnected or paired with someone else. */
  const active = (): AeroPhoneChoice | null =>
    chosen &&
    runtime.telegramHost?.getCredential(chosen.telegramBotId)?.ownerUserId === chosen.ownerUserId
      ? chosen
      : null

  const projectOf = (automation: Automation): string => {
    const repoId = getAutomationRunRepoId(automation)
    return (
      store.getBots().find((bot) => bot.id === automation.bot?.botId)?.name ??
      store.getRepos().find((repo) => repo.id === repoId)?.displayName ??
      repoId
    )
  }

  const made = createAeroPhoneDesk({
    saved: () => chosen,
    chosen: active,
    client: (id) => runtime.telegramHost?.getClient(id) ?? null,
    claim: async (id, updateId) => {
      // Its first updates can come in before the runtime holds the host.
      const host =
        runtime.telegramHost ?? (await runtime.telegramHostLifecycle?.startIfConfigured())
      if (!host) {
        throw new Error('The Telegram connector is not running')
      }
      return host.stateStore.claimMessage(id, `u:${updateId}`)
    },
    projects: listProjects,
    services: () => aeroDecisionServices(authorize),
    retriage: (path, board, card) =>
      retriageAnsweredAeroKanbanCard({ path, board, card }, authorize, {
        control: currentAeroAutonomyControl,
        language: aeroKanbanLanguage(mainI18n.language)
      }),
    language: () => mainI18n.language,
    notes: async (root) => (await listAeroInbox(root)).notes,
    automations: () =>
      store.listAutomations().map((automation) => {
        const {
          nextRunAt: _next,
          lastRunAt: _last,
          updatedAt: _updated,
          ...definition
        } = automation
        return {
          id: automation.id,
          name: automation.name,
          project: projectOf(automation),
          definition: JSON.stringify(definition)
        }
      }),
    runAutomation: (id) => runtime.runAutomationNow(id),
    stopped: isAeroStopped,
    onControlChange: onAeroAutonomyControlChange,
    answer: (question) => answerFromAeroProject(question, store, authorize),
    quota: readQuota,
    places: () => store.getRepos().map(({ id, displayName }) => ({ id, name: displayName })),
    routines: () =>
      store.listAutomations().map((automation) => {
        const projectId = getAutomationRunRepoId(automation)
        const { name, enabled, rrule, dtstart, on, nextRunAt } = automation
        const project = projectOf(automation)
        return { name, enabled, rrule, dtstart, on, nextRunAt, projectId, project }
      }),
    workspaces: async () =>
      (
        await runtime.parts.overview.getWorktreePs(ALL_WORKSPACES, true, false, undefined, {
          agentInventory: true
        })
      ).worktrees.filter(
        ({ isArchived, worktreeId }) => !isArchived && worktreeId !== FLOATING_TERMINAL_WORKTREE_ID
      ),
    stop: async () => {
      const { stopRuns, dataDirectory } = aeroDecisionServices(authorize)
      setAeroAutonomyEmergencyStop(true)
      stopRuns()
      await mutateAeroAutonomyControl(dataDirectory, '', {
        action: 'stop',
        engaged: true,
        note: 'Stopped from Telegram'
      })
    }
  })
  desk = made

  let timer: ReturnType<typeof setTimeout> | undefined
  const look = (delay: number): void => {
    timer = setTimeout(() => {
      load()
        .then(made.announce)
        .then(
          () => look(LOOK_MS),
          () => look(Math.min(delay * 2, MAX_LOOK_MS))
        )
    }, delay)
  }
  let loading: Promise<void> | null = null
  /** Reads the saved choice once; a failed read is tried again by whoever needs it next. */
  const load = (): Promise<void> =>
    (loading ??= readAeroPhoneChoice().then(
      (saved) => {
        chosen = saved
      },
      (error: unknown) => {
        loading = null
        throw error
      }
    ))
  ready = async () => {
    await load()
    if (chosen) {
      await runtime.telegramHostLifecycle?.startIfConfigured()
    }
  }
  setAeroPhoneGate(async (cred, update) => {
    try {
      await load()
    } catch (error) {
      return passWithoutAeroPhoneChoice(update, error)
    }
    return made.gate(cred, update)
  })
  look(LOOK_MS)
  app.once('will-quit', () => {
    clearTimeout(timer)
    made.reset()
  })

  async function state(): Promise<AeroPhoneState> {
    // Unreadable shows as off, and choosing again repairs it.
    await load().catch(() => undefined)
    const host = await runtime.telegramHostLifecycle?.startIfConfigured().catch(() => null)
    const bots = (host?.listBotStatuses() ?? []).filter((bot) => bot.ownerTelegramUserId)
    return {
      bots: bots.map(({ telegramBotId, botUsername }) => ({ telegramBotId, botUsername })),
      chosen: active()?.telegramBotId ?? null
    }
  }

  for (const channel of ['get', 'choose']) {
    ipcMain.removeHandler(`aeroPhone:${channel}`)
  }
  ipcMain.handle('aeroPhone:get', (event) => {
    assertAeroTrustedSender(event)
    return state()
  })
  ipcMain.handle('aeroPhone:choose', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    const id = ChooseInput.parse(given)
    await load().catch(() => undefined)
    const ownerUserId = id === null ? null : runtime.telegramHost?.getCredential(id)?.ownerUserId
    if (id !== null && !ownerUserId) {
      throw new Error('That Telegram bot is not paired with its owner')
    }
    const next = id !== null && ownerUserId ? { telegramBotId: id, ownerUserId } : null
    if (next === null) {
      // Off takes effect even when it cannot be saved.
      chosen = null
      made.reset()
    }
    await saveAeroPhoneChoice(next)
    made.reset()
    chosen = next
    loading = Promise.resolve()
    if (next) {
      void made.greet().catch(() => undefined)
    }
    return state()
  })
}
