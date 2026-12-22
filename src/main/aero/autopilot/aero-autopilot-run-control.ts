import { slugifyAeroKanban } from '../../../shared/aero/aero-kanban-identifiers'
import { AeroAutonomyPause } from '../autonomy/aero-autonomy-runtime'
export type AeroRunControl = { abort: AbortController; publishing: boolean }
const active = new Map<string, AeroRunControl>()
let starting = false
export function reserveAeroAutopilotStart(): () => void {
  if (starting || active.size > 0) {
    throw new Error('An Autopilot run is already starting or running')
  }
  starting = true
  let released = false
  return () => {
    if (!released) {
      starting = false
      released = true
    }
  }
}
const keyOf = (source: string, board: string, card: string) =>
  `${process.platform === 'win32' ? source.toLowerCase() : source}\0${slugifyAeroKanban(board)}\0${card}`
export function isAeroAutopilotRunActive(source: string, board: string, card: string): boolean {
  return active.has(keyOf(source, board, card))
}

export function isAnyAeroAutopilotRunActive(): boolean {
  return starting || active.size > 0
}

export function activateAeroAutopilotRun(
  source: string,
  board: string,
  card: string,
  control: AeroRunControl
): () => void {
  const key = keyOf(source, board, card)
  active.set(key, control)
  return () => {
    active.delete(key)
  }
}
export function stopAeroAutopilotRun(source: string, board: string, card: string): void {
  const control = active.get(keyOf(source, board, card))
  if (!control) {
    throw new Error('This run is not active in this app instance')
  }
  if (control.publishing) {
    throw new Error('Draft delivery has started; wait for it to finish')
  }
  control.abort.abort(new Error('Stopped by the owner'))
}

export function stopAllAeroAutopilotRuns(): { stopped: number; finishing: number } {
  let stopped = 0,
    finishing = 0
  for (const control of active.values()) {
    if (control.publishing) {
      finishing++
    } else {
      control.abort.abort(new AeroAutonomyPause('global-stop', 'Aero autonomy was stopped'))
      stopped++
    }
  }
  return { stopped, finishing }
}
