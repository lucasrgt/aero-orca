import { join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  AERO_GOAL_BUDGET_MAX,
  AERO_GOAL_BUDGET_MIN,
  readAeroGoalBudget,
  type AeroGoalBudget,
  type AeroGoalBudgetResult
} from '../../../shared/aero/aero-goal-budget'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readAeroListFile } from '../aero-list-file'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { AeroClaudeTokenMeter } from './aero-claude-token-meter'
import {
  clearAeroClaudeGoal,
  isAeroGoalActive,
  readAeroChatGoal,
  setAeroCodexGoalBudget
} from './aero-goal-budget-chat'

const SAVE_MS = 5_000

let budgets: AeroGoalBudget[] = []
let loading: Promise<void> | null = null
let changed: (list: AeroGoalBudget[]) => void = () => {}
let saveTimer: ReturnType<typeof setTimeout> | null = null
let writing: Promise<void> = Promise.resolve()
const meters = new Map<string, AeroClaudeTokenMeter>()

function path(): string {
  return join(getAppEnvironment().getPath('userData'), 'aero-goal-budgets.json')
}

async function load(): Promise<void> {
  const saved = await readAeroListFile(path(), readAeroGoalBudget)
  // A stop the last run did not finish starts over on the next usage.
  budgets = saved.map((budget) =>
    budget.state === 'stopping' ? { ...budget, state: 'counting' } : budget
  )
}

/** Runs at startup, since the usage hook reads only memory; every writer waits for it. */
export function loadAeroGoalBudgets(): Promise<void> {
  loading ??= load().catch((error: unknown) => {
    loading = null
    throw error
  })
  return loading
}

export async function listAeroGoalBudgets(): Promise<AeroGoalBudget[]> {
  await loadAeroGoalBudgets()
  return budgets
}

export function onAeroGoalBudgetsChanged(listener: (list: AeroGoalBudget[]) => void): void {
  changed = listener
}

function save(): void {
  saveTimer = null
  const contents = `${JSON.stringify(budgets, null, 2)}\n`
  writing = writing
    .then(() => writePluginFileAtomically(path(), contents))
    .catch((error: unknown) => console.warn('[aero] Saving goal budgets failed', error))
}

/** Usage arrives many times a turn; it is shown and saved every few seconds at most. */
function put(sessionId: string, next: AeroGoalBudget | null, now = true): void {
  budgets = [...budgets.filter((budget) => budget.sessionId !== sessionId), ...(next ? [next] : [])]
  if (now) {
    if (saveTimer) {
      clearTimeout(saveTimer)
    }
    save()
    changed(budgets)
    return
  }
  if (!saveTimer) {
    saveTimer = setTimeout(() => {
      save()
      changed(budgets)
    }, SAVE_MS)
    saveTimer.unref?.()
  }
}

const budgetOf = (sessionId: string): AeroGoalBudget | undefined =>
  budgets.find((budget) => budget.sessionId === sessionId)

async function stopGoal(budget: AeroGoalBudget): Promise<void> {
  const { sessionId } = budget
  put(sessionId, { ...budget, state: 'stopping' })
  const host = getStructuredAgentSessionHost()
  try {
    const chat = host && (await readAeroChatGoal(host, sessionId))
    if (!host || !chat || !isAeroGoalActive(chat.goal, budget.objective)) {
      // That goal already ended, so nothing is left to stop.
      put(sessionId, null)
      return
    }
    await clearAeroClaudeGoal(host, sessionId, budget.objective)
    const latest = budgetOf(sessionId)
    if (latest?.state === 'stopping') {
      put(sessionId, { ...latest, state: 'spent' })
    }
  } catch (error) {
    console.warn('[aero] A goal over its budget did not stop; it is tried again', error)
    const latest = budgetOf(sessionId)
    if (latest?.state === 'stopping') {
      put(sessionId, { ...latest, state: 'counting' })
    }
  }
}

/** Every Claude frame passes here; chats without a budget cost one lookup. */
export function observeAeroClaudeGoalUsage(
  sessionId: string,
  frame: Record<string, unknown>
): void {
  const budget = budgetOf(sessionId)
  if (!budget || budget.state === 'spent') {
    return
  }
  const meter = meters.get(sessionId) ?? new AeroClaudeTokenMeter()
  meters.set(sessionId, meter)
  const added = meter.observe(frame)
  if (added === 0) {
    return
  }
  const next = { ...budget, used: budget.used + added }
  put(sessionId, next, false)
  if (next.state === 'counting' && next.used >= next.tokens) {
    void stopGoal(next)
  }
}

export async function setAeroGoalBudget(
  sessionId: string,
  tokens: number | null
): Promise<AeroGoalBudgetResult> {
  if (
    tokens !== null &&
    (!Number.isInteger(tokens) || tokens < AERO_GOAL_BUDGET_MIN || tokens > AERO_GOAL_BUDGET_MAX)
  ) {
    return { ok: false, reason: 'invalid' }
  }
  const host = getStructuredAgentSessionHost()
  const chat = host && (await readAeroChatGoal(host, sessionId))
  if (!host || !chat?.goal || (chat.goal.status !== 'active' && chat.goal.status !== 'paused')) {
    return { ok: false, reason: 'no-goal' }
  }
  if (chat.agent === 'codex') {
    return (await setAeroCodexGoalBudget(host, sessionId, chat.goal, tokens))
      ? { ok: true }
      : { ok: false, reason: 'refused' }
  }
  if (chat.agent !== 'claude') {
    return { ok: false, reason: 'unsupported' }
  }
  await loadAeroGoalBudgets()
  meters.delete(sessionId)
  put(
    sessionId,
    tokens === null
      ? null
      : { sessionId, objective: chat.goal.objective, tokens, used: 0, state: 'counting' }
  )
  return { ok: true }
}

export async function dismissAeroGoalBudget(sessionId: string): Promise<void> {
  await loadAeroGoalBudgets()
  if (budgetOf(sessionId)?.state === 'spent') {
    put(sessionId, null)
  }
}
