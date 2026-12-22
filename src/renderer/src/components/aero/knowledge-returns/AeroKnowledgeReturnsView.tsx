import { useEffect, useState } from 'react'
import { Progress } from '@/components/ui/progress'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import {
  AERO_KNOWLEDGE_PULLS,
  type AeroKnowledgePull,
  type AeroKnowledgeReturns
} from '../../../../../shared/aero/aero-knowledge-returns'
import { formatContextTokenCount } from '../../../../../shared/native-chat/native-chat-context-usage-summary'

function pullLabel(pull: AeroKnowledgePull, t: Translate): string {
  switch (pull) {
    case 'query':
      return t('aero.returns.query', 'searches')
    case 'explore':
      return t('aero.returns.explore', 'topic explorations')
    case 'read':
      return t('aero.returns.read', 'notes opened')
    case 'pack':
      return t('aero.returns.packs', 'packs requested')
    case 'nya_recall':
      return t('aero.returns.scars', 'scar recalls')
  }
}

/** The Autonomy tab's view of whether the notes put into every chat earn their tokens. */
export function AeroKnowledgeReturnsView({ path }: { path: string }): React.JSX.Element | null {
  const t = useTranslate()
  const [returns, setReturns] = useState<AeroKnowledgeReturns | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    window.api.aeroAutonomy.knowledgeReturns({ path }).then(
      (value) => {
        if (live) {
          setReturns(value)
          setError(null)
        }
      },
      (reason: unknown) => {
        if (live) {
          setError(reason instanceof Error ? reason.message : String(reason))
        }
      }
    )
    return () => {
      live = false
    }
  }, [path])
  if (!returns && !error) {
    return null
  }
  const pack = returns?.pack
  const pulls = AERO_KNOWLEDGE_PULLS.filter((pull) => returns?.byPull[pull])
  return (
    <section
      className="space-y-1 border-t border-border pt-2 text-xs"
      aria-label={t('aero.returns.title', 'Knowledge pack use')}
    >
      <h3 className="font-semibold">{t('aero.returns.title', 'Knowledge pack use')}</h3>
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
      {returns && !pack && returns.pulls + returns.previousPulls === 0 && (
        <p className="text-muted-foreground">
          {t('aero.returns.empty', 'No chat has received or looked up this project’s notes yet.')}
        </p>
      )}
      {returns && pack && (
        <>
          <p>
            {t(
              'aero.returns.used',
              '{{used}} of the {{notes}} notes every chat starts with were opened again in the last 7 days.',
              { used: pack.used, notes: pack.notes }
            )}
          </p>
          <Progress
            value={pack.notes === 0 ? 0 : (pack.used / pack.notes) * 100}
            aria-label={t('aero.returns.share', 'Share of the pack’s notes opened again')}
          />
          <p className="text-muted-foreground">
            {t(
              'aero.returns.cost',
              'About {{tokens}} tokens per chat, {{total}} over the {{chats}} chats of the last 7 days.',
              {
                tokens: formatContextTokenCount(pack.tokens),
                total: formatContextTokenCount(returns.packTokens),
                chats: returns.chats
              }
            )}
          </p>
        </>
      )}
      {returns && returns.pulls + returns.previousPulls > 0 && (
        <p className="text-muted-foreground">
          {t(
            'aero.returns.pulls',
            'Looked up {{pulls}} times in the last 7 days, {{previous}} in the 7 before.',
            { pulls: returns.pulls, previous: returns.previousPulls }
          )}
          {pulls.length > 0 &&
            ` ${pulls.map((pull) => `${returns.byPull[pull]} ${pullLabel(pull, t)}`).join(' · ')}`}
        </p>
      )}
    </section>
  )
}
