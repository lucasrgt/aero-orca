import type { Translate } from '@/i18n/use-translate'
import type { AeroChatLoop } from '../../../../../shared/aero/aero-chat-loop'
import { aeroLaterWhen } from '../scheduled-messages/aero-later-when'

function pausedStatus(loop: AeroChatLoop, t: Translate): string {
  switch (loop.paused) {
    case 'stopped':
      return t('aero.loop.pausedStopped', 'Paused: you stopped the turn')
    case 'removed':
      return t('aero.loop.pausedRemoved', 'Paused: its message left the queue')
    case 'global-stop':
      return t('aero.loop.pausedGlobalStop', 'Paused: Aero autonomy is stopped')
    case 'errors':
      return t('aero.loop.pausedErrors', 'Paused: {{count}} failed turns in a row', {
        count: loop.errorStreak
      })
    case 'closed':
      return t('aero.loop.pausedClosed', 'Paused: the chat was closed')
    case 'user':
    case null:
      return t('aero.loop.paused', 'Paused')
  }
}

/** What the loop is doing now, in a few words. */
export function aeroLoopStatus(loop: AeroChatLoop, now: number, t: Translate): string {
  const { phase } = loop
  if (phase.kind === 'ended') {
    return phase.why === 'done'
      ? t('aero.loop.done', 'Finished: the agent reported it done')
      : t('aero.loop.cap', 'Ended at its turn limit')
  }
  if (loop.paused) {
    return pausedStatus(loop, t)
  }
  if (phase.kind === 'rotating') {
    return t('aero.loop.rotating', 'Clearing the full chat, then going on')
  }
  if (phase.kind === 'turn') {
    return t('aero.loop.running', 'Running')
  }
  if (phase.until <= now && phase.why !== 'budget') {
    return t('aero.loop.nextFree', 'Next turn when the chat is free')
  }
  if (phase.why === 'budget') {
    return t(
      'aero.loop.waitBudget',
      'Waiting: the dollar budget is used up, or unattended work waits for you to resume it in Autonomy'
    )
  }
  const when = aeroLaterWhen(phase.until, now)
  return phase.why === 'limit'
    ? t('aero.loop.waitLimit', 'Usage limit reached, continues at {{when}}', { when })
    : phase.why === 'error'
      ? t('aero.loop.waitError', 'The turn failed, tries again at {{when}}', { when })
      : t('aero.loop.waitIdle', 'The agent is waiting, next turn at {{when}}', { when })
}
