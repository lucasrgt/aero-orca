import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { visibleAeroText } from '../../../../../shared/aero/aero-facts'
import { AeroCardFacts } from './AeroCardFacts'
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

/** A suggested card, with everything it says: Accept makes it a normal card, Dismiss moves it to Done. */
export function AeroSuggestionDecision({
  item,
  busy,
  onDecide
}: Props<'suggestion'>): React.JSX.Element {
  const t = useTranslate()
  const [comment, setComment] = useState('')
  const { card } = item
  const decide = (action: 'accept' | 'dismiss') => {
    void onDecide({
      kind: 'suggestion',
      board: item.board,
      card: card.id,
      action,
      fingerprint: card.fingerprint,
      comment
    })
  }
  return (
    <div className="space-y-2">
      {card.suggestion?.reason && (
        <p className="whitespace-pre-wrap break-words text-xs">
          {visibleAeroText(card.suggestion.reason)}
        </p>
      )}
      <div className="max-h-96 overflow-y-auto scrollbar-sleek rounded-md border border-border p-2">
        <AeroCardFacts facts={card.suggestion?.facts ?? []} />
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.decisions.suggestionHelp',
          'Others may have written this text. After you accept it, agents work from what is shown above. It is not triaged or run before that. If you dismiss it, the card moves to Done and its source is not suggested again.'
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
          disabled={busy || !card.suggestion?.facts}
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
 * A PR AeroFortress delivered. There is no Orca run behind it, so Merge takes the commit AeroFortress
 * verified from AeroFortress's own records on this machine (never from the card); without that record
 * it is refused and the owner merges on GitHub. The owner can also open the PR, return it or discard it.
 */
export function AeroExternalDeliveryDecision({
  item,
  busy,
  onDecide
}: Props<'external_delivery'>): React.JSX.Element {
  const t = useTranslate()
  const ci = useId()
  const [comment, setComment] = useState('')
  const [waiveCi, setWaiveCi] = useState(false)
  const pr = item.card.outcome?.pr ?? ''
  const decide = (action: 'merge' | 'request_changes' | 'discard') => {
    void onDecide({
      kind: 'external_delivery',
      board: item.board,
      card: item.card.id,
      pr,
      action,
      comment,
      ...(action === 'merge' && waiveCi ? { waiveCi: true } : {})
    })
  }
  return (
    <div className="space-y-2">
      {item.card.outcome?.summary && (
        <p className="whitespace-pre-wrap break-words text-xs">{item.card.outcome.summary}</p>
      )}
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.decisions.externalMergeHelp',
          'AeroFortress delivered this PR. Merge merges only the commit AeroFortress verified, read from its own records on this computer; without that record, merge it on GitHub. Request changes closes the PR and sends the card back; Discard closes it.'
        )}
      </p>
      <CommentField
        value={comment}
        busy={busy}
        label={t('aero.autopilot.reviewComment', 'Review comment')}
        onChange={setComment}
      />
      <Label htmlFor={ci} variant="settings" className="items-start">
        <Checkbox
          id={ci}
          checked={waiveCi}
          disabled={busy}
          onCheckedChange={(value) => setWaiveCi(value === true)}
        />
        {t('aero.decisions.externalWaiveCi', 'Merge without passing CI (comment required)')}
      </Label>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={busy || !GITHUB_PR.test(pr) || (waiveCi && !comment.trim())}
          onClick={() => {
            decide('merge')
          }}
        >
          {t('aero.decisions.externalMerge', 'Merge')}
        </Button>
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
