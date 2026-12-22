import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  AERO_LOOP_DEFAULT_TURNS,
  parseAeroRepeatCommand,
  readAeroChatLoop,
  type AeroChatLoop,
  type AeroLoopAction,
  type AeroLoopStartResult
} from '../../../shared/aero/aero-chat-loop'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import {
  getStructuredAgentSessionHost,
  onStructuredAgentSessionHostChanged
} from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { quitTeardownStartGate } from '../../startup/quit/quit-teardown-start-gate'
import { readAeroWorkspace } from '../aero-workspace-reader'
import {
  currentAeroAutonomyControl,
  onAeroAutonomyEmergencyStop
} from '../autonomy/aero-autonomy-runtime'
import { aeroLoopChat, newAeroLoopOperationId } from './aero-loop-chat'
import { AeroLoopDriver } from './aero-loop-driver'
import { readAeroLoopRotation } from './aero-loop-rotation'
import { isAeroLoopOverBudget, trackAeroLoopTurns } from './aero-loop-spend'
import { AeroLoopsStore } from './aero-loops-store'

const FILE = 'aero-chat-loops.json'
/** Turn ends wake a loop at once; while one is live, this covers waits, restarts and misses. */
const TICK_MS = 15_000

type Service = { store: AeroLoopsStore; driver: AeroLoopDriver }

let service: Promise<Service> | null = null
let tick: (() => Promise<void>) | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let changed: (list: AeroChatLoop[]) => void = () => {}
// Quit cuts the running turns; a loop judges that only after the restart.
const chat = aeroLoopChat(() =>
  quitTeardownStartGate.hasStarted() ? null : getStructuredAgentSessionHost()
)

const globalStop = async (): Promise<boolean> => (await currentAeroAutonomyControl()).stop.engaged

async function openLoops(): Promise<Service> {
  const path = join(getAppEnvironment().getPath('userData'), FILE)
  const store = await AeroLoopsStore.open(path, (list) => {
    changed(list)
    scheduleTick(driver)
  })
  const driver = new AeroLoopDriver({
    store,
    chat,
    globalStop,
    rotation: readAeroLoopRotation,
    overBudget: (loop) => isAeroLoopOverBudget(loop.id),
    now: Date.now,
    mintOperationId: newAeroLoopOperationId
  })
  trackAeroLoopTurns(
    (sessionId) =>
      store.read().find((loop) => loop.sessionId === sessionId && loop.phase.kind === 'turn')?.id ??
      null
  )
  return { store, driver }
}

/** A file that could not be read is tried again on the next call, never replaced. */
function loops(): Promise<Service> {
  service ??= openLoops().then(
    (opened) => {
      scheduleTick(opened.driver)
      return opened
    },
    (error: unknown) => {
      service = null
      throw error
    }
  )
  return service
}

const unavailable = (error: unknown): void => console.warn('[aero] Chat loops could not run', error)

function scheduleTick(driver: AeroLoopDriver): void {
  if (timer || !tick || driver.due().length === 0) {
    return
  }
  const run = tick
  timer = setTimeout(() => {
    void run()
      .catch(unavailable)
      .then(() => {
        timer = null
        scheduleTick(driver)
      })
  }, TICK_MS)
  timer.unref?.()
}

export function onAeroLoopsChanged(listener: (list: AeroChatLoop[]) => void): void {
  changed = listener
}

export const listAeroLoops = async (): Promise<AeroChatLoop[]> => (await loops()).store.read()

export const actOnAeroChatLoop = async (id: string, action: AeroLoopAction): Promise<boolean> =>
  (await loops()).driver.act(id, action)

/** Loops saved by the last run carry on once their chats' host is up. */
export function startAeroLoops(
  runtime: Pick<OrcaRuntimeService, 'ensureStructuredAgentSessionHost'>
): void {
  if (tick) {
    return
  }
  let stopWatching = (): void => {}
  const watch = (): void => {
    stopWatching()
    stopWatching =
      getStructuredAgentSessionHost()?.subscribeTurnCompletions({
        id: 'aero-loops',
        emit: (event) => {
          if (event.type === 'completion') {
            void loops()
              .then(({ driver }) => driver.tick(event.completion.sessionId))
              .catch(unavailable)
          }
        }
      }) ?? (() => {})
  }
  onStructuredAgentSessionHostChanged(watch)
  watch()
  tick = async () => {
    const { driver } = await loops()
    if (driver.due().length === 0) {
      return
    }
    if (!getStructuredAgentSessionHost()) {
      await runtime.ensureStructuredAgentSessionHost()
    }
    await driver.tick()
  }
  onAeroAutonomyEmergencyStop(
    () =>
      void loops()
        .then(({ driver }) => driver.stopTurns().then(() => scheduleTick(driver)))
        .catch(unavailable)
  )
  void loops()
    .then(({ driver }) => scheduleTick(driver))
    .catch(unavailable)
}

/** The saved loop as its file reads now, one the agent wrote in this very turn included. */
async function savedLoop(
  sessionId: string,
  name: string
): Promise<{ prompt: string; max: number } | null> {
  const host = getStructuredAgentSessionHost()
  const location = host?.deps.store.getConversation(sessionId)?.location
  if (!host || location?.executionHostId !== LOCAL_EXECUTION_HOST_ID || location.wslDistro) {
    return null
  }
  const path = await host.deps.resolveWorkspacePath?.(location.workspaceId).catch(() => null)
  const found = path
    ? (await readAeroWorkspace(path)).loops.find((loop) => loop.name === name)
    : undefined
  return found?.goal.trim()
    ? {
        prompt: found.stop ? `${found.goal}\n\nDone when: ${found.stop}` : found.goal,
        max: found.max
      }
    : null
}

export async function startAeroChatLoop(
  sessionId: string,
  draft: string
): Promise<AeroLoopStartResult> {
  const command = parseAeroRepeatCommand(draft)
  if (!command || command.kind === 'invalid') {
    return { ok: false, reason: 'invalid' }
  }
  const saved = command.kind === 'saved' ? await savedLoop(sessionId, command.name) : null
  if (command.kind === 'saved' && !saved) {
    return { ok: false, reason: 'saved-not-found' }
  }
  if (await globalStop()) {
    return { ok: false, reason: 'global-stop' }
  }
  const { store, driver } = await loops()
  const now = Date.now()
  const loop: AeroChatLoop = {
    id: randomUUID(),
    sessionId,
    ...(command.kind === 'saved' ? { name: command.name } : {}),
    prompt: command.kind === 'prompt' ? command.prompt : (saved?.prompt ?? ''),
    max: command.max ?? saved?.max ?? AERO_LOOP_DEFAULT_TURNS,
    turn: 0,
    createdAt: now,
    phase: { kind: 'waiting', why: 'idle', until: 0 },
    paused: null,
    seenTurn: null,
    stopHandledAt: now,
    idleStreak: 0,
    errorStreak: 0
  }
  // A saved loop's file can hold more than a loop takes; it would not survive a restart.
  if (!readAeroChatLoop(loop)) {
    return { ok: false, reason: 'too-long' }
  }
  const view = await chat.read(loop)
  if (!view || view === 'missing' || view.closed) {
    return { ok: false, reason: 'chat-unavailable' }
  }
  // What the chat already said signals nothing to this loop.
  if (!store.add({ ...loop, seenTurn: view.turns.at(-1)?.id ?? null })) {
    return { ok: false, reason: 'already-looping' }
  }
  try {
    await store.saved()
  } catch {
    store.update(loop.id, () => null)
    return { ok: false, reason: 'not-saved' }
  }
  void driver.wake(loop.id)
  return { ok: true }
}
