import { translate } from '../../host/aero-translate-port'
import type { AeroPhoneCard } from './aero-phone-buttons'
import { aeroPhoneLine } from './aero-phone-text'

const MAX_LISTED = 10
const RUN_TTL_MS = 10 * 60_000

export type AeroPhoneAutomation = {
  id: string
  name: string
  /** The project it works in, or the bot it belongs to. */
  project: string
  /** Everything that decides what a run does; a press runs only what was listed. */
  definition: string
}

export type AeroPhoneRunDeps = {
  automations: () => AeroPhoneAutomation[]
  runAutomation: (id: string) => Promise<unknown>
  /** True as well when the controls cannot be read. */
  stopped: () => Promise<boolean>
}

const stoppedCard = (): AeroPhoneCard => ({
  text: translate(
    'aero.phone.isStopped',
    'Aero is stopped, so nothing was started. Release Stop in the app.'
  )
})

async function start(deps: AeroPhoneRunDeps, listed: AeroPhoneAutomation): Promise<AeroPhoneCard> {
  const name = nameOf(listed)
  if (await deps.stopped()) {
    return stoppedCard()
  }
  const current = deps.automations().find(({ id }) => id === listed.id)
  if (JSON.stringify(current) !== JSON.stringify(listed)) {
    return {
      text: translate(
        'aero.phone.runChanged',
        'Not started: {{name}} changed since this list. Send /run again.',
        { name }
      )
    }
  }
  try {
    await deps.runAutomation(listed.id)
    return { text: translate('aero.phone.started', 'Started: {{name}}', { name }) }
  } catch (error) {
    return {
      text: translate('aero.phone.notStarted', 'Not started: {{name}}. {{reason}}', {
        name,
        reason: aeroPhoneLine(error instanceof Error ? error.message : String(error), 600)
      })
    }
  }
}

const nameOf = ({ name, project }: AeroPhoneAutomation): string =>
  `${aeroPhoneLine(name, 120)} [${aeroPhoneLine(project, 80)}]`

/** Paid work: the message only lists, and one press starts one automation. */
export async function aeroPhoneRunCard(
  deps: AeroPhoneRunDeps,
  query: string
): Promise<AeroPhoneCard> {
  if (await deps.stopped()) {
    return stoppedCard()
  }
  const found = deps
    .automations()
    .filter(({ name }) => name.toLowerCase().includes(query.toLowerCase()))
  if (found.length === 0) {
    return { text: translate('aero.phone.noAutomation', 'No automation matches.') }
  }
  const listed = found.slice(0, MAX_LISTED)
  const title =
    found.length > MAX_LISTED
      ? translate(
          'aero.phone.runMany',
          'Which automation should start? These are the first ones; send /run with part of a name to narrow it down.'
        )
      : translate('aero.phone.run', 'Which automation should start?')
  return {
    text: [title, ...listed.map((item, index) => `${index + 1}. ${nameOf(item)}`)].join('\n'),
    ttlMs: RUN_TTL_MS,
    buttons: listed.map((item, index) => ({
      label: `${index + 1}. ${aeroPhoneLine(item.name, 50)}`,
      press: () => start(deps, item)
    }))
  }
}
