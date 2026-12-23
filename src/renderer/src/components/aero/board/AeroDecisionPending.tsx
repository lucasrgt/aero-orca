import { useId, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { visibleAeroText } from '../../../../../shared/aero/aero-facts'
import { AeroAutopilotEvaluation } from './AeroAutopilotEvaluation'
import { AeroExternalDeliveryDecision, AeroSuggestionDecision } from './AeroCardDecisions'
import { AeroCardIssue } from './AeroCardIssue'
import { AeroCreditDecision } from './AeroCreditDecision'
import { AeroQuestionAnswer } from './AeroQuestionAnswer'
import {
  AERO_DECISION_NOTE_MAX,
  type AeroDecisionInput,
  type AeroPendingDecision
} from '../../../../../shared/aero/aero-decisions'

/** One pending item, decided through the control its kind already has on the board. */
export function AeroDecisionPending({
  path,
  item,
  reportOnly,
  busy,
  onDecide,
  onChanged
}: {
  path: string
  item: AeroPendingDecision
  reportOnly: boolean
  busy: boolean
  onDecide: (decision: AeroDecisionInput) => Promise<void>
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const title =
    item.kind === 'credit'
      ? t('aero.decisions.creditTitle', 'Credit for all authorized projects')
      : `${item.boardName} · ${visibleAeroText(item.card.title)}`
  return (
    <li className="space-y-2 border-b border-border py-3" data-aero-decision={item.key}>
      <p className="break-words text-sm font-medium">{title}</p>
      {reportOnly && (
        <p className="text-xs text-muted-foreground">
          {t('aero.decisions.waitsForReport', 'Waits for the daily report')}
        </p>
      )}
      {item.kind === 'delivery' && (
        <>
          {item.card.outcome?.pr && (
            <p className="break-all font-mono text-xs text-muted-foreground">
              {item.card.outcome.pr}
            </p>
          )}
          <AeroAutopilotEvaluation
            path={path}
            board={item.board}
            card={item.card}
            onChanged={onChanged}
          />
        </>
      )}
      {item.kind === 'external_delivery' && (
        <>
          {item.card.outcome?.pr && (
            <p className="break-all font-mono text-xs text-muted-foreground">
              {item.card.outcome.pr}
            </p>
          )}
          <AeroExternalDeliveryDecision item={item} busy={busy} onDecide={onDecide} />
        </>
      )}
      {item.kind === 'suggestion' && (
        <>
          <AeroSuggestionDecision item={item} busy={busy} onDecide={onDecide} />
          <AeroCardIssue path={path} board={item.board} card={item.card} onChanged={onChanged} />
        </>
      )}
      {item.kind === 'question' && (
        <AeroQuestionDecision item={item} busy={busy} onDecide={onDecide} />
      )}
      {item.kind === 'credit' && <AeroCreditDecision item={item} busy={busy} onDecide={onDecide} />}
    </li>
  )
}

function AeroQuestionDecision({
  item,
  busy,
  onDecide
}: {
  item: Extract<AeroPendingDecision, { kind: 'question' }>
  busy: boolean
  onDecide: (decision: AeroDecisionInput) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate(),
    id = useId()
  const [comment, setComment] = useState('')
  return (
    <div className="space-y-2">
      <Label variant="settings" htmlFor={`${id}-comment`}>
        {t('aero.decisions.answerComment', 'Comment logged with the answer (optional)')}
      </Label>
      <Input
        id={`${id}-comment`}
        value={comment}
        maxLength={AERO_DECISION_NOTE_MAX}
        disabled={busy}
        onChange={(event) => setComment(event.target.value)}
      />
      <AeroQuestionAnswer
        question={item.question}
        busy={busy}
        onAnswer={(answer) => {
          void onDecide({
            kind: 'question',
            board: item.board,
            card: item.card.id,
            question: item.question.id,
            answer,
            comment
          })
        }}
      />
    </div>
  )
}
