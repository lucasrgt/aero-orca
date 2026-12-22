import type { useTranslate } from '@/i18n/use-translate'
import {
  AERO_DISPATCH_SKIPS,
  type AeroDispatchReason,
  type AeroDispatchSkip,
  type AeroDispatchStatus
} from '../../../../../shared/aero/aero-autopilot-dispatch'

type Translate = ReturnType<typeof useTranslate>

function skippedCards(t: Translate, skipped: AeroDispatchReason['skipped'] = {}): string {
  const names = {
    held: t('aero.dispatch.skip.held', 'waiting for you to confirm them'),
    triage: t('aero.dispatch.skip.triage', 'without triage or specification'),
    blocked: t('aero.dispatch.skip.blocked', 'waiting for another card'),
    ran: t('aero.dispatch.skip.ran', 'already run, yours to repeat'),
    delivered: t('aero.dispatch.skip.delivered', 'already delivered'),
    suggested: t('aero.dispatch.skip.suggested', 'suggestions to accept'),
    cooldown: t('aero.dispatch.skip.cooldown', 'to be tried again soon')
  } satisfies Record<AeroDispatchSkip, string>
  return AERO_DISPATCH_SKIPS.filter((skip) => skipped[skip])
    .map((skip) => `${names[skip]} (${skipped[skip]})`)
    .join(' · ')
}

/** The one line that says why no card is starting, or which one is next. */
export function aeroDispatchStateLine(t: Translate, status: AeroDispatchStatus): string {
  const { code, detail = '', skipped } = status.reason
  switch (code) {
    case 'off':
      return t('aero.dispatch.state.off', 'Off. Cards run only when you approve them.')
    case 'stopped':
      return t('aero.dispatch.state.stopped', 'Paused: Aero autonomy is stopped.')
    case 'grant':
      return t(
        'aero.dispatch.state.grant',
        'Waiting: your personal authorization for this project is below “pr”.'
      )
    case 'policy-changed':
      return t(
        'aero.dispatch.state.policyChanged',
        'Waiting: the project policy changed since you resumed. Review the change.'
      )
    case 'policy-missing':
      return t(
        'aero.dispatch.state.policyMissing',
        'Waiting: this project has no .aerofortress/autopilot.toml.'
      )
    case 'policy-invalid':
      return t(
        'aero.dispatch.state.policyInvalid',
        'Waiting: the project policy cannot be used. {{detail}}',
        { detail }
      )
    case 'policy-level':
      return t(
        'aero.dispatch.state.policyLevel',
        'Waiting: the project policy allows only “{{detail}}”.',
        { detail }
      )
    case 'policy-source':
      return t(
        'aero.dispatch.state.policySource',
        'Waiting: the project policy does not list “kanban” as a source of work.'
      )
    case 'checks':
      return t(
        'aero.dispatch.state.checks',
        'Waiting: the project policy has no build or test command to prove the work.'
      )
    case 'budget':
      return t('aero.dispatch.state.budget', 'Waiting: set the weekly budget first.')
    case 'usage':
      return t(
        'aero.dispatch.state.usage',
        'Waiting for a fresh Claude usage reading. {{detail}}',
        { detail }
      ).trim()
    case 'week':
      return t(
        'aero.dispatch.state.week',
        'Waiting for your own first Claude activity of this quota week.'
      )
    case 'ask':
      return t(
        'aero.dispatch.state.ask',
        'Outside the credit windows. Approve a work block to run now.'
      )
    case 'ceiling':
      return t(
        'aero.dispatch.state.ceiling',
        'Waiting: there is not enough room below the current credit ceiling.'
      )
    case 'window':
      return t(
        'aero.dispatch.state.window',
        'Waiting: the credit window closes before a full run would end.'
      )
    case 'session':
      return t('aero.dispatch.state.session', 'Waiting: the 5-hour window is almost used up.')
    case 'busy':
      return t('aero.dispatch.state.busy', 'A run is in progress. One card runs at a time.')
    case 'interrupted':
      return t(
        'aero.dispatch.state.interrupted',
        'Waiting: an interrupted run still holds the slot. Recover it from its card.'
      )
    case 'merging':
      return t(
        'aero.dispatch.state.merging',
        'Waiting: a delivery of this project is about to be merged, and the next run starts from it.'
      )
    case 'history':
      return t('aero.dispatch.state.history', 'Waiting: the run history cannot be read.')
    case 'daily':
      return t('aero.dispatch.state.daily', 'Today’s limit of runs in the policy was reached.')
    case 'reserve':
      return t(
        'aero.dispatch.state.reserve',
        'Waiting: what is left of the week is reserved for you by the policy.'
      )
    case 'refused':
      return t('aero.dispatch.state.refused', 'Waiting: {{detail}}', { detail })
    case 'board':
      return t('aero.dispatch.state.board', 'Waiting: the board named in the policy is missing.')
    case 'empty':
      return t('aero.dispatch.state.empty', 'The first column of the policy board is empty.')
    case 'cards':
      return t('aero.dispatch.state.cards', 'No card is ready: {{list}}.', {
        list: skippedCards(t, skipped)
      })
    case 'ready':
      return t('aero.dispatch.state.ready', 'Next: “{{title}}”, within a minute.', {
        title: status.next ?? ''
      })
  }
}
