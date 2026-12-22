import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { AeroArming } from '../../../../../shared/aero/aero-autonomy-arming'
import { formatApiSpendUsd } from '../../../../../shared/agent-usage/display/api-spend-format'
import { AeroArmingProjectCard } from './AeroArmingProjectCard'
import { AeroChangedMark } from './AeroFactRow'
import { AeroNotSandboxNote } from './AeroNotSandboxNote'

/** Exactly what one click puts in force. */
export function AeroUnattendedReview({ arming }: { arming: AeroArming }): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const {
    weeklyPct,
    temporary,
    freePct,
    approvedUntil,
    spendCaps,
    spendResetAt,
    opener,
    projects
  } = arming
  const cap = (usd: number | null) =>
    usd === null ? t('aero.unattended.noDollarLimit', 'no limit') : formatApiSpendUsd(usd, locale)
  const mark = (name: string) => arming.changed?.includes(name) && <AeroChangedMark />
  const dateTime = uiDateTimeFormat({ dateStyle: 'medium', timeStyle: 'short' })
  const weekday = uiDateTimeFormat({ weekday: 'short' })
  // 2023-01-01 was a Sunday.
  const days = opener?.schedule.days.map((day) => weekday.format(new Date(2023, 0, 1 + day)))
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        {arming.changed
          ? t(
              'aero.unattended.compared',
              'What differs from your last review is marked. The marks only help you look, so check everything.'
            )
          : t('aero.unattended.notCompared', 'There is no earlier review to compare with.')}
      </p>
      {arming.stopped && (
        <p role="status" className="text-xs font-medium">
          {t(
            'aero.unattended.stopped',
            'Stop is engaged. It stays engaged after you resume, and nothing runs until you release it.'
          )}
        </p>
      )}
      <section className="space-y-1.5">
        <h3 className="text-xs font-semibold">
          {t('aero.unattended.budgetTitle', 'Weekly Claude quota it may use')}
        </h3>
        <ul className="space-y-1 text-xs">
          <li>
            {weeklyPct === null
              ? t('aero.unattended.noBudget', 'No weekly budget is set, so no run can start.')
              : t('aero.unattended.weekly', 'Up to {{pct}}% of the week.', { pct: weeklyPct })}
            {mark('weeklyPct')}
          </li>
          {temporary && (
            <li>
              {t('aero.unattended.temporary', 'Up to {{pct}}% until {{when}}.', {
                pct: temporary.pct,
                when: dateTime.format(temporary.until)
              })}
              {mark('temporary')}
            </li>
          )}
          <li>
            {t(
              'aero.unattended.free',
              'Up to {{pct}}% in the free window (Fri 17:00 – Sun 04:00).',
              {
                pct: freePct
              }
            )}
            {mark('freePct')}
          </li>
          {approvedUntil !== null && (
            <li>
              {t('aero.unattended.approved', 'Approved to work until {{when}}.', {
                when: dateTime.format(approvedUntil)
              })}
              {mark('approvedUntil')}
            </li>
          )}
        </ul>
      </section>
      <section className="space-y-1.5">
        <h3 className="text-xs font-semibold">
          {t('aero.unattended.dollarsTitle', 'Dollars it may spend per day')}
        </h3>
        <ul className="space-y-1 text-xs">
          <li>
            {t('aero.unattended.dollarsDaily', 'Everything Aero runs: {{cap}}.', {
              cap: cap(spendCaps.daily)
            })}
            {mark('spendCaps.daily')}
          </li>
          <li>
            {t('aero.unattended.dollarsAgent', 'Each card’s Autopilot agent: {{cap}}.', {
              cap: cap(spendCaps.agent)
            })}
            {mark('spendCaps.agent')}
          </li>
          <li>
            {t('aero.unattended.dollarsLoop', 'Each chat loop: {{cap}}.', {
              cap: cap(spendCaps.loop)
            })}
            {mark('spendCaps.loop')}
          </li>
          {spendResetAt !== null && (
            <li>
              {t('aero.unattended.dollarsReset', 'Counted again from {{when}}.', {
                when: dateTime.format(spendResetAt)
              })}
              {mark('spendResetAt')}
            </li>
          )}
        </ul>
      </section>
      {opener && (
        <section className="space-y-1.5">
          <h3 className="text-xs font-semibold">
            {t('aero.unattended.openerTitle', 'Claude 5-hour window')}
          </h3>
          <p className="text-xs [overflow-wrap:anywhere]">
            {t(
              'aero.unattended.opener',
              'Sends a very small request with {{account}} on {{days}} at {{times}}.',
              {
                account: opener.account || '—',
                days: days?.join(', '),
                times: opener.schedule.times.join(', ')
              }
            )}
            {mark('opener')}
          </p>
        </section>
      )}
      <section className="space-y-1.5">
        <h3 className="text-xs font-semibold">{t('aero.unattended.projectsTitle', 'Projects')}</h3>
        {projects.length > 0 ? (
          <ul className="space-y-2">
            {projects.map((project) => (
              <AeroArmingProjectCard key={project.path} project={project} />
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t('aero.unattended.noProjects', 'No project is authorized.')}
          </p>
        )}
      </section>
      <AeroNotSandboxNote />
    </div>
  )
}
