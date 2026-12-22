import { useTranslate } from '@/i18n/use-translate'
import type {
  AeroKanbanPanelBoard,
  AeroKanbanPanelCard
} from '../../../../../shared/aero/aero-kanban-panel'

/** The cards this one was cut into, or the card it was cut out of. */
export function AeroCardSplitLinks({
  board,
  card
}: {
  board: AeroKanbanPanelBoard
  card: AeroKanbanPanelCard
}): React.JSX.Element | null {
  const t = useTranslate()
  const pieces = board.cards.filter((candidate) => candidate.splitFrom === card.id)
  const parent = board.cards.find((candidate) => candidate.id === card.splitFrom)
  if (card.splitFrom) {
    return (
      <p className="break-words text-xs text-muted-foreground">
        {t('aero.kanban.splitFrom', 'Part of: {{card}}', {
          card: parent?.title || card.splitFrom
        })}
      </p>
    )
  }
  if (pieces.length === 0) {
    return null
  }
  const columnOf = (id: string) => board.columns.find((column) => column.id === id)?.title || id
  return (
    <div className="space-y-1 text-xs">
      <p className="font-medium">{t('aero.kanban.splitInto', 'Split into')}</p>
      <ul className="list-disc space-y-1 pl-4">
        {pieces.map((piece) => (
          <li key={piece.id} className="break-words">
            {piece.title || piece.id}{' '}
            <span className="text-muted-foreground">{columnOf(piece.column)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
