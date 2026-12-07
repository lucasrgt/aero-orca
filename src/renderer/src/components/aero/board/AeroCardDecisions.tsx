import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import {
  AERO_DECISION_NOTE_MAX,
  type AeroDecisionInput,
  type AeroPendingDecision
} from '../../../../../shared/aero/aero-decisions'

type Props<Kind extends AeroPendingDecision['kind']> = {
  item: Extract<AeroPendingDecision, { kind: Kind }>
  busy: boolean
  onDecide: (decision: AeroDecisionInput) => Promise<void>
}

function CommentField({
  value,
  busy,
  label,
  onChange
}: {
  value: string
  busy: boolean
  label: string
  onChange: (next: string) => void
}): React.JSX.Element {
  const id = useId()
  return (
    <>
      <Label variant="settings" htmlFor={id}>
        {label}
      </Label>
      <Input
        id={id}
        value={value}
        maxLength={AERO_DECISION_NOTE_MAX}
        disabled={busy}
        onChange={(event) => onChange(event.target.value)}
      />
    </>
  )
}

/** A card AeroFortress suggested: Accept makes it a normal card, Dismiss moves it to Done. */
export function AeroSuggestionDecision({
  item,
  busy,
  onDecide
}: Props<'suggestion'>): React.JSX.Element {
  const t = useTranslate()
  const [comment, setComment] = useState('')
  const { card } = item
  const decide = (action: 'accept' | 'dismiss') => {
    void onDecide({ kind: 'suggestion', board: item.board, card: card.id, action, comment })
  }
  return (
    <div className="space-y-2">
      {card.suggestion?.reason && (
        <p className="whitespace-pre-wrap break-words text-xs">{card.suggestion.reason}</p>
      )}
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.decisions.suggestionHelp',
          'Suggested by AeroFortress. It is not triaged or run until you accept it; dismissing moves it to Done.'
        )}
      </p>
      <CommentField
        value={comment}
        busy={busy}
        label={t('aero.decisions.comment', 'Comment (optional)')}
        onChange={setComment}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => {
            decide('accept')
          }}
        >
          {t('aero.decisions.suggestionAccept', 'Accept suggestion')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => {
            decide('dismiss')
          }}
        >
          {t('aero.decisions.suggestionDismiss', 'Dismiss suggestion')}
        </Button>
      </div>
    </div>
  )
}

const GITHUB_PR = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/

/**
 * A PR AeroFortress delivered. There is no Orca run behind it, so the commit AeroFortress verified is
 * not on record here: Merge is left to GitHub, and the owner can open the PR, return it or discard it.
 */
export function AeroExternalDeliveryDecision({
  item,
  busy,
  onDecide
}: Props<'external_delivery'>): React.JSX.Element {
  const t = useTranslate()
  const [comment, setComment] = useState('')
  const pr = item.card.outcome?.pr ?? ''
  const decide = (action: 'request_changes' | 'discard') => {
    void onDecide({
      kind: 'external_delivery',
      board: item.board,
      card: item.card.id,
      pr,
      action,
      comment
    })
  }
  return (
    <div className="space-y-2">
      {item.card.outcome?.summary && (
        <p className="whitespace-pre-wrap break-words text-xs">{item.card.outcome.summary}</p>
      )}
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.decisions.externalHelp',
          'AeroFortress delivered this PR, so Orca has no record of the commit it verified and cannot merge it. Open it to merge on GitHub, or return or discard it here.'
        )}
      </p>
      <CommentField
        value={comment}
        busy={busy}
        label={t('aero.autopilot.reviewComment', 'Review comment')}
        onChange={setComment}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={!GITHUB_PR.test(pr)}
          onClick={() => {
            openAppHttpLink(pr, { destination: 'system' })
          }}
        >
          {t('aero.decisions.openPr', 'Open PR')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !comment.trim()}
          onClick={() => {
            decide('request_changes')
          }}
        >
          {t('aero.autopilot.requestChanges', 'Request changes')}
        </Button>
        <Button
          size="sm"
          variant="destructive"
          disabled={busy}
          onClick={() => {
            decide('discard')
          }}
        >
          {t('aero.autopilot.discard', 'Discard delivery')}
        </Button>
      </div>
    </div>
  )
}
