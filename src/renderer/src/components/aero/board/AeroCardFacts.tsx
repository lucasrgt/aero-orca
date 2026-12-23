import { useTranslate } from '@/i18n/use-translate'
import type { AeroFact } from '../../../../../shared/aero/aero-facts'
import { AeroFactRow } from '../unattended/AeroFactRow'

function nameOf(t: ReturnType<typeof useTranslate>, key: string): string | null {
  if (key === 'desc') {
    return t('aero.dispatch.cardDescription', 'Description')
  }
  if (key === 'spec.story') {
    return t('aero.dispatch.cardStory', 'Story')
  }
  const [, number, part] = /^spec\.acceptance\.(\d+)\.(given|when|then)$/.exec(key) ?? []
  if (!part) {
    return null
  }
  const label =
    part === 'given'
      ? t('aero.kanban.given', 'Given')
      : part === 'when'
        ? t('aero.kanban.when', 'when')
        : t('aero.kanban.then', 'then')
  return `${t('aero.kanban.criterionNumber', 'Criterion {{number}}', { number })}: ${label}`
}

/** Everything a card would tell an agent, except the title its caller shows. */
export function AeroCardFacts({ facts }: { facts: readonly AeroFact[] }): React.JSX.Element {
  const t = useTranslate()
  const rows = facts
    .filter(({ key }) => key !== 'title')
    .map((fact) => ({ ...fact, name: nameOf(t, fact.key) }))
  return (
    <dl className="space-y-1 text-xs">
      {[...rows.filter(({ name }) => name), ...rows.filter(({ name }) => !name)].map(
        ({ key, name, value }) => (
          <AeroFactRow key={key} name={name ?? key} code={name === null}>
            {value}
          </AeroFactRow>
        )
      )}
    </dl>
  )
}
