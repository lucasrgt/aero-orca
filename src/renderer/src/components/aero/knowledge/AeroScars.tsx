import { useCallback, useMemo, useState } from 'react'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger
} from '@/components/ui/accordion'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { formatUiRelativeTimeFromDate } from '@/i18n/relative-time-format'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroScarCard } from '../../../../../shared/aero/aero-knowledge-panel'
import { useAeroKnowledgeLoad } from './use-aero-knowledge-load'

const MAX_SHOWN = 100

function matches(scar: AeroScarCard, words: string[]): boolean {
  const text = [scar.title, scar.lesson, ...scar.tags, ...scar.scope].join('\n').toLowerCase()
  return words.every((word) => text.includes(word))
}

/** Read only: agents record a scar through the NYA tools, together with the fix it belongs to. */
export function AeroScars({ path, version }: { path: string; version: number }): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const { value: list, error } = useAeroKnowledgeLoad(
    path,
    version,
    useCallback(() => window.api.aeroKnowledge.scars({ path }), [path])
  )
  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return (list?.scars ?? []).filter((scar) => matches(scar, words))
  }, [list, query])
  return (
    <>
      <div className="space-y-2 border-b border-border p-3">
        <p className="text-xs text-muted-foreground">
          {t(
            'aero.knowledge.scarsHelp',
            'Mistakes already made and fixed here. Agents read them before touching the same files.'
          )}
        </p>
        {list && list.scars.length > 0 && (
          <Input
            type="search"
            className="h-8"
            value={query}
            placeholder={t('aero.knowledge.searchScars', 'Search scars')}
            aria-label={t('aero.knowledge.searchScars', 'Search scars')}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 scrollbar-sleek">
        {error && (
          <p role="alert" className="py-3 text-sm break-words text-destructive">
            {error}
          </p>
        )}
        {!list && !error && (
          <p role="status" className="py-3 text-sm text-muted-foreground">
            {t('aero.knowledge.scarsLoading', 'Loading scars…')}
          </p>
        )}
        {list && found.length === 0 && (
          <p className="py-3 text-sm text-muted-foreground">
            {list.scars.length > 0
              ? t('aero.knowledge.scarsNoMatch', 'No scar matches this search.')
              : list.initialized
                ? t('aero.knowledge.scarsEmpty', 'No scars recorded yet.')
                : t(
                    'aero.knowledge.scarsMissing',
                    'This project does not keep scars. Run “nya init” in it to start.'
                  )}
          </p>
        )}
        <Accordion type="multiple">
          {found.slice(0, MAX_SHOWN).map((scar) => (
            <AccordionItem key={scar.id} value={scar.id}>
              <AccordionTrigger>
                <span className="min-w-0 text-left break-words">{scar.title}</span>
              </AccordionTrigger>
              <AccordionContent>
                <div className="space-y-2">
                  <p className="text-sm break-words whitespace-pre-wrap">{scar.lesson}</p>
                  {scar.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {scar.tags.map((tag) => (
                        <Badge key={tag} variant="compactMuted">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {scar.scope.length > 0 && (
                    <ul className="font-mono text-2xs text-muted-foreground">
                      {scar.scope.map((scope) => (
                        <li key={scope} className="break-all">
                          {scope}
                        </li>
                      ))}
                    </ul>
                  )}
                  <ul className="text-xs text-muted-foreground">
                    {scar.occurrences.map((seen) => (
                      <li key={`${seen.at}:${seen.commit ?? ''}`} className="break-words">
                        {formatUiRelativeTimeFromDate(seen.at)}
                        {seen.source && ` · ${seen.source}`}
                        {seen.commit && (
                          <span className="font-mono"> · {seen.commit.slice(0, 10)}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
        {found.length > MAX_SHOWN && (
          <p className="py-3 text-xs text-muted-foreground">
            {t(
              'aero.knowledge.showingFirst',
              'Showing the first {{value0}} of {{value1}}. Search or filter to narrow it.',
              { value0: MAX_SHOWN, value1: found.length }
            )}
          </p>
        )}
      </div>
    </>
  )
}
