import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { AeroAutopilotEvaluation } from './AeroAutopilotEvaluation'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroKanbanPanelCard } from '../../../../../shared/aero/aero-kanban-panel'

export function AeroAutopilotControls({
  path,
  board,
  card,
  onChanged
}: {
  path: string
  board: string
  card: AeroKanbanPanelCard
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const alive = useRef(true)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [minutes, setMinutes] = useState(20)
  const [budget, setBudget] = useState(2)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const active = ['starting', 'running', 'verifying', 'publishing', 'stopping'].includes(
    card.autopilotRun?.state ?? ''
  )
  const ready =
    card.suggested !== true &&
    card.readiness?.verdict === 'ready' &&
    !card.readiness.stale &&
    ['low', 'medium'].includes(card.readiness.risk) &&
    (card.spec?.acceptance.length ?? 0) > 0
  const draft = card.autopilotRun?.pr || card.outcome?.pr
  async function openDraft() {
    try {
      if (draft) {
        openAppHttpLink(draft, { destination: 'system' })
      }
    } catch (reason) {
      if (alive.current) {
        setError(reason instanceof Error ? reason.message : String(reason))
      }
    }
  }
  async function act(action: 'run' | 'stop' | 'recover') {
    const fingerprint = card.fingerprint
    if (pending.current || !fingerprint) {
      return
    }
    pending.current = true
    setBusy(true)
    setError(null)
    await Promise.resolve()
      .then(async () => {
        const request = {
          recover: () =>
            window.api.aeroKanban.recoverRun({
              path,
              board,
              card: card.id,
              id: card.autopilotRun?.id ?? ''
            }),
          stop: () => window.api.aeroKanban.stopRun({ path, board, card: card.id }),
          run: () =>
            window.api.aeroKanban.approveAndRun({
              path,
              board,
              card: card.id,
              fingerprint,
              note,
              maxMinutes: minutes,
              maxBudgetUsd: budget
            })
        }
        await request[action]()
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
    <section
      className="space-y-2 border-t border-border pt-3"
      aria-label={t('aero.autopilot.title', 'Autopilot')}
    >
      <div className="flex items-center gap-2">
        <h4 className="text-xs font-semibold">{t('aero.autopilot.title', 'Autopilot')}</h4>
        {card.autopilotRun && <Badge variant="secondary">{card.autopilotRun.state}</Badge>}
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.autopilot.explanation',
          'Uses your Claude quota in a throwaway copy, rechecks the commit and opens a draft PR. Never merges.'
        )}
      </p>
      {!active && !['merged', 'discarded'].includes(card.autopilotRun?.state ?? '') && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault()
            void act('run')
          }}
        >
          <Label htmlFor={`${id}-note`}>
            {t('aero.autopilot.note', 'Comment for the agent (optional)')}
          </Label>
          <Input
            id={`${id}-note`}
            value={note}
            maxLength={4000}
            disabled={busy}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor={`${id}-minutes`}>
                {t('aero.autopilot.minutes', 'Time limit (minutes)')}
              </Label>
              <Input
                id={`${id}-minutes`}
                type="number"
                min={1}
                max={120}
                step={1}
                required
                disabled={busy}
                value={minutes}
                onChange={(event) => setMinutes(Number(event.target.value))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${id}-budget`}>
                {t('aero.autopilot.budget', 'Cost ceiling (USD estimate)')}
              </Label>
              <Input
                id={`${id}-budget`}
                type="number"
                min={0.01}
                max={100}
                step={0.01}
                required
                disabled={busy}
                value={budget}
                onChange={(event) => setBudget(Number(event.target.value))}
              />
            </div>
          </div>
          <Button
            type="submit"
            size="sm"
            disabled={busy || !ready || !card.fingerprint || card.autopilotRun?.state === 'review'}
          >
            {t('aero.autopilot.approveRun', 'Approve and run')}
          </Button>
          {!ready && (
            <p className="text-xs text-muted-foreground">
              {t(
                'aero.autopilot.needsReady',
                'Triage this card and resolve its questions before running it.'
              )}
            </p>
          )}
        </form>
      )}
      {active && (
        <Button
          size="sm"
          variant="outline"
          disabled={
            busy || (card.autopilotRun?.runningHere && card.autopilotRun?.state === 'publishing')
          }
          onClick={() => {
            void act(card.autopilotRun?.runningHere ? 'stop' : 'recover')
          }}
        >
          {card.autopilotRun?.runningHere
            ? t('aero.autopilot.stop', 'Stop run')
            : t('aero.autopilot.recover', 'Recover interrupted run')}
        </Button>
      )}
      {card.autopilotRun?.reason && (
        <p role="status" className="whitespace-pre-wrap break-words text-xs">
          {card.autopilotRun.reason}
        </p>
      )}
      {card.outcome && (
        <div className="space-y-1 text-xs">
          <p className="font-semibold">{t('aero.autopilot.lastResult', 'Last delivered result')}</p>
          <p className="whitespace-pre-wrap break-words">{card.outcome.summary}</p>
          <Badge variant="secondary">
            {card.outcome.fullyProven
              ? t('aero.autopilot.proven', 'Fully proven')
              : t('aero.autopilot.unproven', 'Proof incomplete')}
          </Badge>
          <p className="break-all font-mono">{card.outcome.verifiedSha}</p>
        </div>
      )}
      {draft && (
        <Button
          variant="link"
          size="sm"
          onClick={() => {
            void openDraft()
          }}
        >
          {t('aero.autopilot.openDraft', 'Open draft PR')}
        </Button>
      )}
      <AeroAutopilotEvaluation
        key={`${card.autopilotRun?.id ?? ''}:${card.fingerprint}`}
        path={path}
        board={board}
        card={card}
        onChanged={onChanged}
      />
      {error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
