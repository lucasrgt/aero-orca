import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { AeroKanbanPanelQuestion } from '../../../../../shared/aero/aero-kanban-panel'
import { aeroQuestionFor } from '../../../../../shared/aero/aero-kanban-translation'

/** One card question: its answer once given, otherwise its options and a free answer. */
export function AeroQuestionAnswer({
  question,
  busy,
  onAnswer
}: {
  question: AeroKanbanPanelQuestion
  busy: boolean
  onAnswer: (answer: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const field = useId()
  const [answer, setAnswer] = useState('')
  const shown = aeroQuestionFor(question, useIntlLocale())
  if (question.answer) {
    return (
      <div className="space-y-1 text-sm">
        <p>{shown.question}</p>
        <p className="whitespace-pre-wrap break-words">{shown.answer}</p>
      </div>
    )
  }
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (answer.trim()) {
          onAnswer(answer.trim())
        }
      }}
    >
      <Label htmlFor={field}>{shown.question}</Label>
      {shown.options.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {shown.options.map(({ value, label }) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => onAnswer(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      )}
      <Input
        id={field}
        value={answer}
        onChange={(event) => setAnswer(event.target.value)}
        disabled={busy}
        required
      />
      <Button type="submit" size="sm" disabled={busy || !answer.trim()}>
        {t('aero.kanban.answer', 'Answer')}
      </Button>
    </form>
  )
}
