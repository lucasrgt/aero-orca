import { useTranslate } from '@/i18n/use-translate'
import { formatUiRelativeTimeFromDate } from '@/i18n/relative-time-format'
import type { AeroRadarBoard } from '../../../../../shared/aero/radar/aero-radar-tree'
import { aeroRadarRoleLabel, aeroRadarScoreRows, aeroRadarVerdictLabel } from './aero-radar-labels'

/** What the board of advisors said about a finding. It only advises; the owner decides. */
export function AeroRadarBoardReview({ board }: { board: AeroRadarBoard }): React.JSX.Element {
  const t = useTranslate()
  return (
    <section className="space-y-2 border-t border-border pt-3">
      <h3 className="text-xs font-medium text-muted-foreground">
        {t('aero.radar.board', 'Board of advisors')} · {formatUiRelativeTimeFromDate(board.at)}
      </h3>
      <p className="text-sm font-medium">{aeroRadarVerdictLabel(t, board.verdict)}</p>
      <p className="text-sm break-words whitespace-pre-wrap">{board.rationale}</p>
      {board.next_question && (
        <p className="text-sm break-words">
          <span className="text-muted-foreground">
            {t('aero.radar.nextQuestion', 'Next question')}:
          </span>{' '}
          {board.next_question}
        </p>
      )}
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-xs">
        {aeroRadarScoreRows(t, board.scores).map(([name, score]) => (
          <div key={name} className="contents">
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="tabular-nums">{score}/5</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.radar.scoreHelp',
          'High is good for agent fit and demand, and bad for the other scores.'
        )}
      </p>
      {board.advisors.length > 0 && (
        <ul className="space-y-1 text-xs">
          {board.advisors.map(({ role, take }) => (
            <li key={role} className="break-words">
              <span className="font-medium">{aeroRadarRoleLabel(t, role)}:</span> {take}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
