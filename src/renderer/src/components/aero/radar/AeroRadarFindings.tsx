import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroRadarCard } from '../../../../../shared/aero/radar/aero-radar-panel'
import { AeroNoteButton } from '../knowledge/AeroNoteButton'
import {
  aeroRadarDecisionLabel,
  aeroRadarLensLabel,
  aeroRadarPilotLabel,
  aeroRadarVerdictLabel,
  formatRadarReais
} from './aero-radar-labels'

const HOTTEST = 20
const MAX_INDENT = 6

/** Every finding under the one it was dug from; a cycle in an edited file is not followed. */
function treeOrder(findings: readonly AeroRadarCard[]): (readonly [AeroRadarCard, number])[] {
  const ids = new Set(findings.map(({ id }) => id))
  const children = new Map<string, AeroRadarCard[]>()
  for (const card of findings) {
    const parent = ids.has(card.parent) ? card.parent : ''
    children.set(parent, [...(children.get(parent) ?? []), card])
  }
  const rows: (readonly [AeroRadarCard, number])[] = []
  const add = (parent: string, level: number) => {
    const group = children.get(parent) ?? []
    children.delete(parent)
    for (const card of group.toSorted((a, b) => b.heat.heat - a.heat.heat)) {
      rows.push([card, level])
      add(card.id, level + 1)
    }
  }
  add('', 0)
  return rows
}

function FindingRow({
  card,
  onOpen
}: {
  card: AeroRadarCard
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <AeroNoteButton onClick={onOpen}>
      <span className="flex w-full items-start gap-2">
        <span className="min-w-0 flex-1 break-words">{card.title}</span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {t('aero.radar.heat', 'Heat {{value0}}', { value0: card.heat.heat.toFixed(0) })}
        </span>
      </span>
      <span className="text-xs text-muted-foreground">
        {aeroRadarLensLabel(t, card.lens)}
        {card.heat.estimated &&
          ` · ${t('aero.radar.incomeRange', '{{value0}} to {{value1}} a month', {
            value0: formatRadarReais(card.monthly_brl_low),
            value1: formatRadarReais(card.monthly_brl_high)
          })}`}
      </span>
      {(card.decision !== 'pending' || card.board || card.pilot || card.held) && (
        <span className="flex flex-wrap gap-1">
          {card.decision !== 'pending' && (
            <Badge variant="compactOutline">{aeroRadarDecisionLabel(t, card.decision)}</Badge>
          )}
          {card.board && (
            <Badge variant="compactMuted">
              {t('aero.radar.boardSays', 'Board: {{value0}}', {
                value0: aeroRadarVerdictLabel(t, card.board.verdict)
              })}
            </Badge>
          )}
          {card.pilot && (
            <Badge variant="compactMuted">
              {t('aero.radar.pilot.badge', 'Pilot: {{value0}}', {
                value0: aeroRadarPilotLabel(t, card.pilot.status)
              })}
            </Badge>
          )}
          {card.held && (
            <Badge variant="compactMuted">{t('aero.radar.import.badge', 'Imported')}</Badge>
          )}
        </span>
      )}
    </AeroNoteButton>
  )
}

export function AeroRadarFindings({
  findings,
  onOpen
}: {
  findings: readonly AeroRadarCard[]
  onOpen: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [view, setView] = useState<'ranking' | 'tree'>('ranking')
  const [all, setAll] = useState(false)
  if (findings.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t(
          'aero.radar.empty',
          'No findings yet. The first round scans the lenses and fills this list.'
        )}
      </p>
    )
  }
  const ranking = findings
    .flatMap((card) => (card.rank === null ? [] : [{ card, rank: card.rank }]))
    .toSorted((a, b) => a.rank - b.rank)
  const pilots = ranking.filter(({ card }) => card.pilot?.status === 'ready')
  const shown = all ? ranking : ranking.slice(0, HOTTEST)
  return (
    <section className="space-y-2" aria-label={t('aero.radar.findings', 'Findings')}>
      {pilots.length > 0 && (
        <div className="border-b border-border pb-2">
          <h3 className="text-xs font-medium text-muted-foreground">
            {t('aero.radar.pilot.waiting', 'Pilots that wait for your decision')}
          </h3>
          <ul>
            {pilots.map(({ card }) => (
              <li key={card.id}>
                <FindingRow card={card} onOpen={() => onOpen(card.id)} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex gap-1">
        <Button
          size="xs"
          variant={view === 'ranking' ? 'secondary' : 'ghost'}
          aria-pressed={view === 'ranking'}
          onClick={() => setView('ranking')}
        >
          {t('aero.radar.ranking', 'Hottest first')}
        </Button>
        <Button
          size="xs"
          variant={view === 'tree' ? 'secondary' : 'ghost'}
          aria-pressed={view === 'tree'}
          onClick={() => setView('tree')}
        >
          {t('aero.radar.tree', 'By origin')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.radar.heatHelp',
          'Heat is how much money, how soon, how simple and how well proven, against your goal.'
        )}
      </p>
      {view === 'ranking' ? (
        <ol>
          {shown.map(({ card }) => (
            <li key={card.id}>
              <FindingRow card={card} onOpen={() => onOpen(card.id)} />
            </li>
          ))}
        </ol>
      ) : (
        <ul>
          {treeOrder(findings).map(([card, level]) => (
            <li key={card.id} style={{ paddingLeft: `${Math.min(level, MAX_INDENT) * 0.75}rem` }}>
              <div className={level > 0 ? 'border-l border-border' : undefined}>
                <FindingRow card={card} onOpen={() => onOpen(card.id)} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {view === 'ranking' && ranking.length > HOTTEST && (
        <Button size="xs" variant="ghost" onClick={() => setAll(!all)}>
          {all
            ? t('aero.radar.showHottest', 'Show only the hottest')
            : t('aero.radar.showAll', 'Show all ({{value0}})', { value0: ranking.length })}
        </Button>
      )}
    </section>
  )
}
