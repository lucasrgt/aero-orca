import type { useTranslate } from '@/i18n/use-translate'
import type { AeroSuggestLast } from '../../../../../shared/aero/intake/aero-intake-panel'
import type { AeroSuggestReason } from '../../../../../shared/aero/intake/aero-suggest-gate'

type Translate = ReturnType<typeof useTranslate>

/** The one line that says why no suggestion is being looked for. */
export function aeroSuggestStateLine(
  t: Translate,
  { code, detail = '' }: AeroSuggestReason
): string {
  switch (code) {
    case 'record':
      return t(
        'aero.intake.state.record',
        'The suggestions record cannot be used, so nothing is suggested. Repair intake.json, or switch this off to start it over for all projects: dismissed suggestions are forgotten, suggestions are off everywhere and the daily report is off.'
      )
    case 'off':
      return t('aero.intake.state.off', 'Off. Nothing is suggested by itself.')
    case 'paused':
      return t('aero.intake.state.paused', 'Paused until you resume unattended work.')
    case 'stopped':
      return t('aero.dispatch.state.stopped', 'Paused: Aero autonomy is stopped.')
    case 'grant':
      return t(
        'aero.intake.state.grant',
        'Waiting: your personal authorization for this project is below “suggest”.'
      )
    case 'policy-changed':
      return t(
        'aero.dispatch.state.policyChanged',
        'Waiting: the project policy changed since you resumed. Review the change.'
      )
    case 'policy-invalid':
      return t(
        'aero.dispatch.state.policyInvalid',
        'Waiting: the project policy cannot be used. {{detail}}',
        { detail }
      ).trim()
    case 'policy-level':
      return t(
        'aero.dispatch.state.policyLevel',
        'Waiting: the project policy allows only “{{detail}}”.',
        { detail }
      )
    case 'today':
      return t('aero.intake.state.today', 'Today’s look is done. The next one is tomorrow.')
    case 'room':
      return t(
        'aero.intake.state.room',
        'Waiting: answer the open suggestions first; the policy limits how many may wait.'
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
      return t('aero.intake.state.window', 'Waiting: the credit window is about to close.')
    case 'session':
      return t('aero.dispatch.state.session', 'Waiting: the 5-hour window is almost used up.')
    case 'reserve':
      return t(
        'aero.dispatch.state.reserve',
        'Waiting: what is left of the week is reserved for you by the policy.'
      )
    case 'dollars':
      return t('aero.intake.state.dollars', 'Waiting: {{detail}}.', { detail })
    case 'busy':
      return t('aero.intake.state.busy', 'Waiting: a run holds the board.')
    case 'ready':
      return t('aero.intake.state.ready', 'Looks at the project within minutes.')
  }
}

export function aeroSuggestLastLine(t: Translate, last: AeroSuggestLast, when: string): string {
  switch (last.outcome) {
    case 'made':
      return t('aero.intake.last.made', '{{when}}: {{count}} suggestions are waiting for you.', {
        when,
        count: last.count,
        defaultValue_one: '{{when}}: {{count}} suggestion is waiting for you.'
      })
    case 'nothing':
      return t('aero.intake.last.nothing', '{{when}}: nothing worth suggesting. {{detail}}', {
        when,
        detail: last.detail
      }).trim()
    case 'claimed':
      return t('aero.intake.last.claimed', '{{when}}: a look started and has no answer yet.', {
        when
      })
    case 'failed':
      return t('aero.intake.last.failed', '{{when}}: the look failed. {{detail}}', {
        when,
        detail: last.detail
      })
  }
}
