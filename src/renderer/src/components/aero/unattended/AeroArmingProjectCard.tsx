import { useTranslate } from '@/i18n/use-translate'
import type { AeroArmingProject } from '../../../../../shared/aero/aero-autonomy-arming'
import { AeroFactRow } from './AeroFactRow'
import { AeroPolicyFacts } from './AeroPolicyFacts'

/** One project of the saved proposal: what may start, how far it goes, and the policy behind it. */
export function AeroArmingProjectCard({
  project
}: {
  project: AeroArmingProject
}): React.JSX.Element {
  const t = useTranslate()
  const { path, level, limits, merges, policy, curator, suggests, cards } = project
  const changed = new Set(project.changed)
  const name = path.split(/[\\/]/).findLast(Boolean) ?? path
  return (
    <li className="space-y-1.5 rounded-md border border-border p-3">
      <div>
        <h4 className="text-sm font-medium [overflow-wrap:anywhere]">{name}</h4>
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{path}</p>
      </div>
      <p className={merges ? 'text-xs font-medium text-status-warning-text' : 'text-xs'}>
        {merges
          ? t(
              'aero.unattended.merges',
              'Runs the cards you confirm and merges proven deliveries without asking you.'
            )
          : limits
            ? t(
                'aero.unattended.automatic',
                'Runs the cards you confirm and opens draft PRs. It does not merge.'
              )
            : level === 'off'
              ? t('aero.unattended.noRuns', 'No card runs here: the project is not authorized.')
              : t('aero.unattended.manual', 'Runs only the cards you approve one by one.')}
      </p>
      <dl className="space-y-1 text-xs">
        <AeroFactRow
          name={t('aero.unattended.level', 'Your authorization')}
          changed={changed.has('level')}
        >
          {level}
        </AeroFactRow>
        {(limits || changed.has('limits')) && (
          <AeroFactRow
            name={t('aero.unattended.limits', 'Each run')}
            changed={changed.has('limits')}
          >
            {limits
              ? t('aero.unattended.limitsValue', 'up to {{minutes}} min and US${{budget}}', {
                  minutes: limits.maxMinutes,
                  budget: limits.maxBudgetUsd
                })
              : t('aero.unattended.none', 'none')}
          </AeroFactRow>
        )}
        {policy.state === 'valid' ? (
          <AeroPolicyFacts facts={policy.facts} changed={changed} />
        ) : (
          <AeroFactRow
            name={t('aero.unattended.policy', 'Project policy')}
            changed={changed.has('policy')}
          >
            {policy.state === 'missing'
              ? t('aero.unattended.policyMissing', 'missing, so nothing can run')
              : t('aero.unattended.policyInvalid', 'cannot be used, so nothing can run')}
          </AeroFactRow>
        )}
        {(curator || changed.has('curator')) && (
          <AeroFactRow
            name={t('aero.unattended.curator', 'Curator')}
            changed={changed.has('curator')}
          >
            {curator
              ? t('aero.unattended.curatorOn', 'reads each finished chat and proposes notes')
              : t('aero.unattended.curatorOff', 'off')}
          </AeroFactRow>
        )}
        {suggests && (
          <AeroFactRow
            name={t('aero.unattended.suggests', 'Suggestions')}
            changed={changed.has('suggests')}
          >
            {t(
              'aero.unattended.suggestsOn',
              'looks for work once a day and suggests cards for you to accept'
            )}
          </AeroFactRow>
        )}
        {cards.length > 0 && (
          <AeroFactRow name={t('aero.unattended.cards', 'Ready cards')}>
            {t(
              'aero.unattended.cardsWait',
              'They wait until you confirm them on the board: {{titles}}',
              { titles: cards.join(' · ') }
            )}
          </AeroFactRow>
        )}
      </dl>
    </li>
  )
}
