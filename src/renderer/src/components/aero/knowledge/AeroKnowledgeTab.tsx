import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { AeroKnowledgeNotes } from './AeroKnowledgeNotes'
import { AeroKnowledgeNoteView } from './AeroKnowledgeNoteView'
import { AeroKnowledgeReview } from './AeroKnowledgeReview'
import { AeroScars } from './AeroScars'
import { useAeroKnowledge } from './use-aero-knowledge'

const PANE = 'flex min-h-0 flex-1 flex-col overflow-hidden'

/** The project's notes, what needs a person's eyes, and its scars. Mount with `key={path}`. */
export function AeroKnowledgeTab({
  path,
  refreshRequest
}: {
  path: string
  refreshRequest: number
}): React.JSX.Element {
  const t = useTranslate()
  const knowledge = useAeroKnowledge(path, refreshRequest)
  const [section, setSection] = useState('notes')
  const [trail, setTrail] = useState<string[]>([])
  const { list, refresh, version } = knowledge
  const shown = trail.at(-1)
  const open = (id: string) => setTrail((current) => [...current, id])
  if (shown) {
    return (
      <AeroKnowledgeNoteView
        key={shown}
        path={path}
        id={shown}
        version={version}
        cells={list?.cells ?? []}
        onBack={() => setTrail((current) => current.slice(0, -1))}
        onOpen={open}
        onChanged={refresh}
      />
    )
  }
  const stale = list?.stale ?? 0
  return (
    <Tabs value={section} onValueChange={setSection} className="min-h-0 flex-1 gap-0">
      <div className="border-b border-border px-3 py-2">
        <TabsList size="sm" className="w-full">
          <TabsTrigger value="notes">{t('aero.knowledge.notesTab', 'Notes')}</TabsTrigger>
          <TabsTrigger value="review">
            {t('aero.knowledge.reviewTab', 'Review')}
            {stale > 0 && (
              <>
                <Badge variant="secondary" aria-hidden="true">
                  {stale}
                </Badge>
                <span className="sr-only">
                  {t('aero.knowledge.staleCount', '{{value0}} notes to check', { value0: stale })}
                </span>
              </>
            )}
          </TabsTrigger>
          <TabsTrigger value="scars">{t('aero.knowledge.scarsTab', 'Scars')}</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="notes" className={PANE}>
        <AeroKnowledgeNotes path={path} knowledge={knowledge} onOpen={open} />
      </TabsContent>
      <TabsContent value="review" className={PANE}>
        <AeroKnowledgeReview path={path} version={version} onOpen={open} onChanged={refresh} />
      </TabsContent>
      <TabsContent value="scars" className={PANE}>
        <AeroScars path={path} version={version} />
      </TabsContent>
    </Tabs>
  )
}
