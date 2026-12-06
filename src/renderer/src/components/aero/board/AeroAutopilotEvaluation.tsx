import { useEffect, useRef, useState, useId } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { SecuritySurface } from '@/components/ui/security-surface'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroKanbanPanelCard } from '../../../../../shared/aero/aero-kanban-panel'
import type { AeroAutopilotEvaluationInput } from '../../../../../shared/aero/aero-autopilot-run'

export function AeroAutopilotEvaluation({
  path,
  board,
  card,
  onChanged
}: {
  path: string
  board: string
  card: AeroKanbanPanelCard
  onChanged: () => Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate(),
    id = useId(),
    alive = useRef(true),
    pending = useRef(false)
  const [comment, setComment] = useState(''),
    [waiveCi, setWaiveCi] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null)
  const [saved, setSaved] =
    useState<Awaited<ReturnType<typeof window.api.aeroKanban.getEvaluationIntent>>>(null)
  useEffect(() => {
    let current = true
    const runId = card.autopilotRun?.id
    if (runId) {
      void window.api.aeroKanban
        .getEvaluationIntent({ path, board, card: card.id, id: runId })
        .then((record) => {
          if (current) {
            setSaved(record)
            if (record && record.state !== 'done') {
              setComment(record.comment)
              setWaiveCi(record.waiveCi)
            }
          }
        })
        .catch((reason) => {
          if (current) {
            setError(reason instanceof Error ? reason.message : String(reason))
          }
        })
    }
    return () => {
      current = false
    }
  }, [path, board, card.id, card.autopilotRun?.id])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  if (!card.outcome) {
    return null
  }
  if (card.outcome.evaluation) {
    return (
      <p className="text-xs" role="status">
        {t('aero.autopilot.evaluated', 'Evaluation')}: {card.outcome.evaluation.action}
        {card.outcome.evaluation.comment ? ` — ${card.outcome.evaluation.comment}` : ''}
      </p>
    )
  }
  if (card.autopilotRun?.state !== 'review' || !card.fingerprint) {
    return null
  }
  async function evaluate(action: AeroAutopilotEvaluationInput['action']) {
    const run = card.autopilotRun,
      fingerprint = card.fingerprint
    if (pending.current || !run || !fingerprint) {
      return
    }
    pending.current = true
    setBusy(true)
    setError(null)
    await Promise.resolve()
      .then(async () => {
        // The audited evaluation, reached through the decisions inbox so every evaluation is logged.
        await window.api.aeroAutonomy.decide({
          path,
          decision: {
            kind: 'delivery',
            board,
            card: card.id,
            id: run.id,
            fingerprint,
            action,
            comment,
            waiveCi: action === 'merge' && waiveCi
          }
        })
        if (alive.current) {
          await onChanged()
        }
      })
      .catch((reason: unknown) => {
        if (alive.current) {
          setError(reason instanceof Error ? reason.message : String(reason))
        }
      })
      .finally(() => {
        pending.current = false
        if (alive.current) {
          setBusy(false)
        }
      })
  }
  return (
    <SecuritySurface>
      <section
        className="space-y-2 border-t border-border pt-3"
        aria-label={t('aero.autopilot.evaluate', 'Evaluate delivery')}
      >
        {saved && !['refused', 'done'].includes(saved.state) && (
          <div className="space-y-1">
            <p className="text-xs">
              {t('aero.autopilot.savedEvaluation', 'Saved evaluation')}: {saved.action}
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                void evaluate('resume')
              }}
            >
              {t('aero.autopilot.resumeEvaluation', 'Resume saved evaluation')}
            </Button>
          </div>
        )}
        <Label htmlFor={`${id}-comment`}>
          {t('aero.autopilot.reviewComment', 'Review comment')}
        </Label>
        <Input
          id={`${id}-comment`}
          value={comment}
          maxLength={4000}
          disabled={busy}
          onChange={(event) => setComment(event.target.value)}
        />
        <Label htmlFor={`${id}-ci`} variant="settings" className="items-start">
          <Checkbox
            id={`${id}-ci`}
            checked={waiveCi}
            disabled={busy}
            onCheckedChange={(value) => setWaiveCi(value === true)}
          />
          {t(
            'aero.autopilot.localProof',
            'Use the recorded local proof instead of CI (comment required)'
          )}
        </Label>
        <p className="text-xs text-muted-foreground">
          {t(
            'aero.autopilot.mergeExplanation',
            'Merge uses only the host-verified commit. Request changes closes the PR and adds your feedback to the next run. Discard closes the PR and keeps its history.'
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={busy || !card.outcome.fullyProven || (waiveCi && !comment.trim())}
            onClick={() => {
              void evaluate('merge')
            }}
          >
            {t('aero.autopilot.mergeVerified', 'Merge verified commit')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !comment.trim()}
            onClick={() => {
              void evaluate('request_changes')
            }}
          >
            {t('aero.autopilot.requestChanges', 'Request changes')}
          </Button>
          <Button
            size="sm"
            variant="destructive"
            disabled={busy}
            onClick={() => {
              void evaluate('discard')
            }}
          >
            {t('aero.autopilot.discard', 'Discard delivery')}
          </Button>
        </div>
        {error && (
          <p role="alert" className="break-words text-sm text-destructive">
            {error}
          </p>
        )}
      </section>
    </SecuritySurface>
  )
}
