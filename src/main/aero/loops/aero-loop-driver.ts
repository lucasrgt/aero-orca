import type { AeroChatLoop, AeroLoopAction } from '../../../shared/aero/aero-chat-loop'
import type { AeroLoopChat } from './aero-loop-chat'
import type { AeroLoopsStore } from './aero-loops-store'
import {
  actOnAeroLoop,
  aeroLoopAfterError,
  aeroLoopEffect,
  aeroLoopGloballyStopped,
  aeroLoopOverBudget,
  aeroLoopNewStop,
  aeroLoopRotated,
  aeroLoopRotating,
  stepAeroLoop
} from './aero-loop-step'

export type AeroLoopDriverDeps = {
  store: AeroLoopsStore
  chat: AeroLoopChat
  /** Rejects while the autonomy controls are not readable: nothing is sent then. */
  globalStop: () => Promise<boolean>
  /** Whether a loop may clear a nearly full chat and go on from a handoff. */
  rotation: () => Promise<boolean>
  /** Whether the dollar budgets are spent. Rejects while they cannot be read: nothing is sent then. */
  overBudget: (loop: AeroChatLoop) => Promise<boolean>
  now: () => number
  mintOperationId: (now: number) => string
}

const runs = (loop: AeroChatLoop): boolean => loop.paused === null && loop.phase.kind !== 'ended'

/** Advances loops one at a time each. Every decision is on disk before the chat hears of it. */
export class AeroLoopDriver {
  private readonly active = new Map<string, Promise<void>>()
  private readonly again = new Set<string>()
  /** Just resumed: the stopped turn that paused them is not a new reason to pause. */
  private readonly resuming = new Set<string>()
  /** The global Stop could not end their turn yet, so a tick tries again even while paused. */
  private readonly unstopped = new Set<string>()

  constructor(private readonly deps: AeroLoopDriverDeps) {}

  /** The loops a tick has work for. */
  due(): AeroChatLoop[] {
    return this.deps.store.read().filter((loop) => runs(loop) || this.unstopped.has(loop.id))
  }

  tick(sessionId?: string): Promise<void> {
    return this.wakeAll(this.due().filter((loop) => !sessionId || loop.sessionId === sessionId))
  }

  /** The global Stop was engaged: a loop the user paused may still have its turn running. */
  stopTurns(): Promise<void> {
    const loops = this.deps.store.read()
    loops.forEach((loop) => this.unstopped.add(loop.id))
    return this.wakeAll(loops)
  }

  private wakeAll(loops: readonly AeroChatLoop[]): Promise<void> {
    return Promise.all(loops.map((loop) => this.wake(loop.id))).then(() => {})
  }

  wake(id: string): Promise<void> {
    const running = this.active.get(id)
    if (running) {
      this.again.add(id)
      return running
    }
    const run = this.drain(id).finally(() => this.active.delete(id))
    this.active.set(id, run)
    return run
  }

  act(id: string, action: AeroLoopAction): boolean {
    if (!this.deps.store.get(id)) {
      return false
    }
    if (action === 'resume' || action === 'now') {
      this.resuming.add(id)
    }
    this.deps.store.update(id, (loop) => actOnAeroLoop(loop, action, this.deps.now()))
    void this.wake(id)
    return true
  }

  private async drain(id: string): Promise<void> {
    do {
      this.again.delete(id)
      try {
        while (await this.advance(id)) {
          // Each step reads the chat again.
        }
      } catch (error) {
        console.warn('[aero] A chat loop could not advance; it tries again later', error)
      }
    } while (this.again.has(id))
  }

  /** True when something changed and the next step can be decided at once. */
  private async advance(id: string): Promise<boolean> {
    const { store, chat } = this.deps
    const loop = store.get(id)
    if (!loop || (!runs(loop) && loop.phase.kind !== 'turn')) {
      this.unstopped.delete(id)
      return false
    }
    if (await this.deps.globalStop()) {
      if (loop.phase.kind === 'turn') {
        this.unstopped.add(id)
        await chat.cancel(loop, loop.phase.operationId)
      }
      this.unstopped.delete(id)
      this.resuming.delete(id)
      store.update(id, (now) =>
        now.phase.kind === 'ended' || (now.paused && now.phase.kind !== 'turn')
          ? now
          : aeroLoopGloballyStopped(now)
      )
      return false
    }
    this.unstopped.delete(id)
    if (!runs(loop)) {
      return false
    }
    const view = await chat.read(loop)
    if (view === null) {
      return false
    }
    // The user acted during the read: decide again from what they chose.
    if (store.get(id) !== loop) {
      return true
    }
    if (view === 'missing') {
      store.update(id, () => null)
      return false
    }
    const now = this.deps.now()
    const env = { now, mintOperationId: () => this.deps.mintOperationId(now) }
    let next = stepAeroLoop(loop, view, env)
    const resumed = this.resuming.has(id)
    if (resumed && next.paused === 'stopped' && !aeroLoopNewStop(loop, view)) {
      next = { ...next, paused: null }
    }
    if (next !== loop) {
      const newMessage =
        next.phase.kind === 'turn' && (loop.phase.kind !== 'turn' || next.turn !== loop.turn)
      if (newMessage && next.phase.kind === 'turn') {
        const { retry } = next.phase
        const over = await this.deps.overBudget(loop)
        if (store.get(id) !== loop) {
          return true
        }
        if (over) {
          this.resuming.delete(id)
          store.update(id, () => aeroLoopOverBudget(loop, retry, now))
          return false
        }
      }
      // The first message goes to the chat as the user left it.
      if (newMessage && next.turn > 1) {
        const handoff = (await this.deps.rotation()) ? await chat.handoff(loop) : null
        if (store.get(id) !== loop) {
          return true
        }
        next = handoff === null ? next : aeroLoopRotating(next, handoff)
      }
      store.update(id, () => next)
      return true
    }
    this.resuming.delete(id)
    const effect = aeroLoopEffect(loop, view, resumed)
    if (!effect || (loop.phase.kind !== 'turn' && loop.phase.kind !== 'rotating')) {
      return false
    }
    await store.saved()
    if (store.get(id) !== loop) {
      return true
    }
    const { operationId } = loop.phase
    if (effect === 'rotate') {
      const cleared = await chat.clear(loop, operationId)
      store.update(id, (current) => aeroLoopRotated(current, cleared, env.mintOperationId()))
      return true
    }
    if (effect === 'release') {
      await chat.release(loop, operationId)
      return false
    }
    const result = await chat.send(loop, operationId)
    store.update(id, (current) => {
      const { phase } = current
      if (phase.kind !== 'turn' || phase.operationId !== operationId) {
        return current
      }
      return result === 'sent'
        ? { ...current, phase: { ...phase, sent: true } }
        : result === 'expired'
          ? { ...current, phase: { ...phase, operationId: env.mintOperationId() } }
          : aeroLoopAfterError(current, now)
    })
    return result === 'expired'
  }
}
