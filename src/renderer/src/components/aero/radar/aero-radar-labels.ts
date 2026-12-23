import { uiDateTimeFormat, uiNumberFormat } from '@/i18n/ui-intl-formatters'
import type { Translate } from '@/i18n/use-translate'
import type { AeroRadarBlock } from '../../../../../shared/aero/radar/aero-radar-gate'
import type { AeroRadarState } from '../../../../../shared/aero/radar/aero-radar-panel'
import { parseAeroRadarWindow } from '../../../../../shared/aero/radar/aero-radar-settings'
import type {
  AeroRadarBoard,
  AeroRadarDecision,
  AeroRadarFinding,
  AeroRadarPilot,
  AeroRadarScores
} from '../../../../../shared/aero/radar/aero-radar-tree'

const REAIS = { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 } as const

const WEEK_TIME = { weekday: 'short', hour: '2-digit', minute: '2-digit' } as const

export const formatRadarReais = (amount: number): string => uiNumberFormat(REAIS).format(amount)

/** `fri 17:00-sun 04:00` with the days in the language of the app. */
export function aeroRadarWindowText(text: string): string {
  const window = parseAeroRadarWindow(text)
  // 2024-01-01 was a Monday.
  const at = (minute: number) => uiDateTimeFormat(WEEK_TIME).format(new Date(2024, 0, 1, 0, minute))
  return window ? window.map(at).join(' – ') : text
}

export function aeroRadarBlockText(t: Translate, block: AeroRadarBlock): string {
  switch (block.code) {
    case 'gap':
      return t('aero.radar.block.gap', 'The gap between rounds ends in {{value0}} min.', {
        value0: block.minutes
      })
    case 'account':
      return t('aero.radar.block.account', 'The Claude account cannot be verified: {{value0}}', {
        value0: block.detail
      })
    case 'running':
      return t('aero.radar.block.running', 'A round is already running.')
    case 'inactive':
      return t('aero.radar.block.inactive', 'Radar is off.')
    case 'resume':
      return t('aero.radar.block.resume', 'The saved settings wait until you resume Radar.')
    case 'waiting':
      return t('aero.radar.block.waiting', 'There is nothing left to do today.')
    case 'full':
      return t(
        'aero.radar.block.full',
        'The list of findings is full. Discard some of them to make room.'
      )
    case 'rounds':
      return t('aero.radar.block.rounds', 'The rounds of today are done.')
    case 'stopped':
      return t('aero.radar.block.stopped', 'Aero autonomy is stopped.')
    case 'no-budget':
      return t(
        'aero.radar.block.noBudget',
        'There is no active weekly budget. Set or resume it in the Autonomy tab.'
      )
    case 'no-reading':
      return t('aero.radar.block.noReading', 'There is no current reading of your Claude usage.')
    case 'waiting-for-week':
      return t(
        'aero.radar.block.waitingForWeek',
        'The new quota week starts with your own first use of Claude.'
      )
    case 'ask':
      return t(
        'aero.radar.block.ask',
        'Outside the credit windows, a scheduled round needs a work block that you approve in the Autonomy tab.'
      )
    case 'session':
      return t('aero.radar.block.session', 'What is left of the 5-hour window is kept for you.')
    case 'ceiling':
      return t('aero.radar.block.ceiling', 'The weekly credit for autonomous work is used up.')
    case 'reserve':
      return t('aero.radar.block.reserve', 'Only your weekly reserve is left.')
    case 'dollars':
      return t(
        'aero.radar.block.dollars',
        'The dollar budgets in the Autonomy tab allow no new round now.'
      )
    case 'pilots-off':
      return t('aero.radar.block.pilotsOff', 'Pilots are off. Allow them in the Radar settings.')
    case 'pilots':
      return t('aero.radar.block.pilots', 'The pilots of today are done.')
    case 'pilot-unfit':
      return t('aero.radar.block.pilotUnfit', 'This finding can no longer get a pilot.')
  }
}

const CODES = [
  'inactive',
  'stopped',
  'no-budget',
  'no-reading',
  'waiting-for-week',
  'ask',
  'session',
  'ceiling',
  'reserve',
  'pilots-off'
] as const

/** Why the last round failed: a code of ours, or what the CLI said. */
export function aeroRadarErrorText(t: Translate, error: string): string {
  const code = CODES.find((known) => error === `blocked:${known}`)
  if (code) {
    return aeroRadarBlockText(t, { code })
  }
  switch (error) {
    case 'blocked:account':
      return t('aero.radar.error.account', 'The Claude account changed while it ran.')
    case 'stopped':
      return t('aero.radar.error.stopped', 'You stopped it.')
    case 'interrupted':
      return t('aero.radar.error.interrupted', 'The app closed while it ran.')
    case 'timeout':
      return t('aero.radar.error.timeout', 'It took longer than the longest round allowed.')
    case 'no-answer':
      return t('aero.radar.error.noAnswer', 'Claude did not answer in the expected form.')
    case 'no-readme':
      return t('aero.radar.error.noReadme', 'Claude ended without writing the README.')
    default:
      return error
  }
}

export function aeroRadarWorkText(t: Translate, { origin, title }: AeroRadarState['next']): string {
  const value0 = title ?? ''
  switch (origin) {
    case 'dig':
      return t('aero.radar.work.dig', 'Dig deeper into “{{value0}}”', { value0 })
    case 'auto-dig':
      return t('aero.radar.work.autoDig', 'Dig deeper on its own into “{{value0}}”', { value0 })
    case 'board':
      return t('aero.radar.work.board', 'The board reviews “{{value0}}”', { value0 })
    case 'pilot':
      return t('aero.radar.work.pilot', 'Write a pilot of “{{value0}}”', { value0 })
    case 'news':
      return t('aero.radar.work.news', 'Scan the news of Brazil, the US and Europe')
    case 'adjacent':
      return t('aero.radar.work.adjacent', 'Scan for themes next to the hottest ones')
    case 'wait':
      return t('aero.radar.work.wait', 'Nothing left for today')
    case 'scan':
      return t('aero.radar.work.scan', 'Scan the lenses for new themes')
  }
}

export function aeroRadarLensLabel(t: Translate, lens: string): string {
  switch (lens) {
    case 'ai-solutions':
      return t('aero.radar.lens.aiSolutions', 'AI solutions')
    case 'my-projects':
      return t('aero.radar.lens.myProjects', 'My projects')
    case 'content':
      return t('aero.radar.lens.content', 'Content')
    case 'science':
      return t('aero.radar.lens.science', 'Science')
    case 'market-gaps':
      return t('aero.radar.lens.marketGaps', 'Market gaps')
    case 'geo-arbitrage':
      return t('aero.radar.lens.geoArbitrage', 'Countries')
    default:
      return lens
  }
}

export function aeroRadarDecisionLabel(t: Translate, decision: AeroRadarDecision): string {
  switch (decision) {
    case 'pending':
      return t('aero.radar.decision.pending', 'Waiting for your decision')
    case 'deeper':
      return t('aero.radar.decision.deeper', 'Marked to dig deeper')
    case 'park':
      return t('aero.radar.decision.park', 'Parked')
    case 'project':
      return t('aero.radar.decision.project', 'Project')
    case 'discard':
      return t('aero.radar.decision.discard', 'Discarded')
  }
}

export function aeroRadarPilotLabel(
  t: Translate,
  status: AeroRadarPilot['status'] | 'building'
): string {
  switch (status) {
    case 'building':
      return t('aero.radar.pilot.building', 'being written')
    case 'ready':
      return t('aero.radar.pilot.ready', 'waits for your decision')
    case 'approved':
      return t('aero.radar.pilot.approved', 'approved')
    case 'discarded':
      return t('aero.radar.pilot.discarded', 'discarded')
    case 'failed':
      return t('aero.radar.pilot.failed', 'failed')
  }
}

export function aeroRadarConfidenceLabel(
  t: Translate,
  confidence: AeroRadarFinding['confidence']
): string {
  switch (confidence) {
    case 'low':
      return t('aero.radar.confidence.low', 'low')
    case 'medium':
      return t('aero.radar.confidence.medium', 'medium')
    case 'high':
      return t('aero.radar.confidence.high', 'high')
  }
}

export function aeroRadarVerdictLabel(t: Translate, verdict: AeroRadarBoard['verdict']): string {
  switch (verdict) {
    case 'kill':
      return t('aero.radar.verdict.kill', 'Drop it')
    case 'park':
      return t('aero.radar.verdict.park', 'Park')
    case 'dig':
      return t('aero.radar.verdict.dig', 'Dig deeper')
    case 'pilot':
      return t('aero.radar.verdict.pilot', 'Ready for a pilot')
  }
}

export function aeroRadarRoleLabel(
  t: Translate,
  role: AeroRadarBoard['advisors'][number]['role']
): string {
  switch (role) {
    case 'investor':
      return t('aero.radar.role.investor', 'Investor')
    case 'operator':
      return t('aero.radar.role.operator', 'Operator')
    case 'market_skeptic':
      return t('aero.radar.role.marketSkeptic', 'Market skeptic')
    case 'ai_lead':
      return t('aero.radar.role.aiLead', 'AI lead')
    case 'ethics_legal':
      return t('aero.radar.role.ethicsLegal', 'Ethics and legal')
  }
}

export const aeroRadarScoreRows = (t: Translate, scores: AeroRadarScores): [string, number][] => [
  [t('aero.radar.score.autonomy', 'Agent fit'), scores.autonomy],
  [t('aero.radar.score.demand', 'Demand'), scores.demand],
  [t('aero.radar.score.saturation', 'Saturation'), scores.saturation],
  [t('aero.radar.score.userEffort', 'Your effort'), scores.user_effort],
  [t('aero.radar.score.credential', 'Credential barrier'), scores.credential_barrier],
  [t('aero.radar.score.legal', 'Legal risk'), scores.legal_risk]
]
