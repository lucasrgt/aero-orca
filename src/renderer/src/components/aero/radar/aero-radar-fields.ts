import type { Translate } from '@/i18n/use-translate'
import type { AeroRadarNumber } from '../../../../../shared/aero/radar/aero-radar-settings'

export type NumberField = { name: AeroRadarNumber; label: string; help: string }

export const goalFields = (t: Translate): NumberField[] => [
  {
    name: 'target_brl_month',
    label: t('aero.radar.set.target', 'Good income (R$ a month)'),
    help: t('aero.radar.set.targetHelp', 'Extra income that already feels very good.')
  },
  {
    name: 'stretch_brl_month',
    label: t('aero.radar.set.stretch', 'Stretch income (R$ a month)'),
    help: t('aero.radar.set.stretchHelp', 'Heat stops growing here. Not under the good income.')
  },
  {
    name: 'hours_week',
    label: t('aero.radar.set.hours', 'Hours a week'),
    help: t('aero.radar.set.hoursHelp', 'Ideas that need more lose heat.')
  },
  {
    name: 'capital_brl',
    label: t('aero.radar.set.capital', 'Capital (R$)'),
    help: t('aero.radar.set.capitalHelp', 'Ideas that need more up front lose heat.')
  }
]
export const limitFields = (t: Translate): NumberField[] => [
  {
    name: 'rounds_per_day',
    label: t('aero.radar.set.rounds', 'Rounds a day'),
    help: t('aero.radar.set.roundsHelp', 'Scans and digs together.')
  },
  {
    name: 'gap_minutes',
    label: t('aero.radar.set.gap', 'Minutes between rounds'),
    help: t('aero.radar.set.gapHelp', 'A round that you start does not wait.')
  },
  {
    name: 'weekly_reserve_pct',
    label: t('aero.radar.set.reserve', 'Weekly reserve (%)'),
    help: t(
      'aero.radar.set.reserveHelp',
      'Radar stops at this last part of your week. Usage is read every 5 minutes, so a round can pass it slightly.'
    )
  },
  {
    name: 'max_round_minutes',
    label: t('aero.radar.set.longest', 'Longest round (minutes)'),
    help: t('aero.radar.set.longestHelp', 'A longer round is stopped with everything it started.')
  },
  {
    name: 'scans_per_day',
    label: t('aero.radar.set.scans', 'Scans a day'),
    help: t('aero.radar.set.scansHelp', '0 turns the scans off.')
  },
  {
    name: 'auto_digs_per_day',
    label: t('aero.radar.set.autoDigs', 'Digs of its own a day'),
    help: t('aero.radar.set.autoDigsHelp', '0 digs only where you ask.')
  },
  {
    name: 'auto_dig_min_heat',
    label: t('aero.radar.set.minHeat', 'Lowest heat for its own digs'),
    help: t('aero.radar.set.minHeatHelp', 'Also decides what the board reviews.')
  },
  {
    name: 'max_depth',
    label: t('aero.radar.set.depth', 'Deepest dig of its own'),
    help: t('aero.radar.set.depthHelp', 'You can still dig deeper by hand.')
  },
  {
    name: 'board_reviews_per_day',
    label: t('aero.radar.set.board', 'Board reviews a day, besides the rounds'),
    help: t('aero.radar.set.boardHelp', 'They have a limit of their own. 0 turns the board off.')
  }
]

export const pilotFields = (t: Translate): NumberField[] => [
  {
    name: 'pilots_per_day',
    label: t('aero.radar.set.pilots', 'Pilots a day'),
    help: t('aero.radar.set.pilotsHelp', 'One that failed counts too.')
  },
  {
    name: 'max_pilot_minutes',
    label: t('aero.radar.set.longestPilot', 'Longest pilot (minutes)'),
    help: t('aero.radar.set.longestPilotHelp', 'A longer one is stopped. Its files stay.')
  }
]

/** Each language by its own name. */
export const LANGUAGES = { 'pt-BR': 'Português (Brasil)', en: 'English' }
export const modelName = (model: string) =>
  `Claude ${model.charAt(0).toUpperCase()}${model.slice(1)}`
