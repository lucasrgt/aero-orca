import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import {
  AERO_DECAYS,
  AERO_ITEM_TYPES,
  AERO_PROVENANCES
} from '../../../../../shared/aero/aero-knowledge-item'
import type {
  AeroKnowledgeDraft,
  AeroKnowledgeFacet,
  AeroKnowledgeNote
} from '../../../../../shared/aero/aero-knowledge-panel'
import { aeroDecayLabel, aeroNoteTypeLabel, aeroProvenanceLabel } from './aero-knowledge-labels'
import { useAeroKnowledgeAction } from './use-aero-knowledge-action'

function ChoiceField({
  label,
  value,
  known,
  disabled,
  nameOf,
  onChange
}: {
  label: string
  value: string
  known: readonly string[]
  disabled: boolean
  nameOf: (value: string) => string
  onChange: (value: string) => void
}): React.JSX.Element {
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger id={id} size="sm" className="w-full min-w-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(known.includes(value) ? known : [...known, value]).map((option) => (
            <SelectItem key={option} value={option}>
              {nameOf(option)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** Creates a note, or edits `note`; saving an edit is refused when the file changed meanwhile. */
export function AeroKnowledgeNoteEditor({
  path,
  note,
  cells,
  onClose,
  onSaved
}: {
  path: string
  note?: AeroKnowledgeNote
  cells: AeroKnowledgeFacet[]
  onClose: () => void
  onSaved: (id: string) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  // The version being edited stays the one that was opened, even when the page behind reloads.
  const [opened] = useState(note)
  const [tags, setTags] = useState(note?.tags.join(', ') ?? '')
  const [draft, setDraft] = useState<AeroKnowledgeDraft>({
    cell: note?.cell ?? '',
    type: note?.type ?? 'fact',
    title: note?.title ?? '',
    body: note?.body ?? '',
    tags: [],
    provenance: note?.provenance ?? 'dito',
    evidence: note?.evidence ?? '',
    decay: note?.decay ?? 'stable'
  })
  const { busy, error, run } = useAeroKnowledgeAction()
  const change = (next: Partial<AeroKnowledgeDraft>) =>
    setDraft((current) => ({ ...current, ...next }))
  const ready = Boolean(draft.cell.trim() && draft.title.trim() && draft.body.trim())
  const save = async () => {
    const complete = {
      ...draft,
      tags: tags
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean)
    }
    let saved = opened?.id ?? ''
    const done = await run(async () => {
      if (opened) {
        await window.api.aeroKnowledge.update({
          path,
          id: opened.id,
          expected: opened.updated,
          draft: complete
        })
      } else {
        saved = (await window.api.aeroKnowledge.create({ path, draft: complete })).id
      }
    })
    if (done) {
      await onSaved(saved)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          onClose()
        }
      }}
    >
      <DialogContent scrollable onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>
            {opened
              ? t('aero.knowledge.editNote', 'Edit note')
              : t('aero.knowledge.newNote', 'New note')}
          </DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (ready) {
              void save()
            }
          }}
        >
          <div className="space-y-1">
            <Label htmlFor={`${id}-title`}>{t('aero.knowledge.noteTitle', 'Title')}</Label>
            <Input
              id={`${id}-title`}
              value={draft.title}
              maxLength={300}
              required
              disabled={busy}
              onChange={(event) => change({ title: event.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-cell`}>{t('aero.knowledge.cell', 'Area')}</Label>
            <Input
              id={`${id}-cell`}
              list={`${id}-cells`}
              value={draft.cell}
              maxLength={120}
              required
              disabled={busy}
              placeholder={t('aero.knowledge.cellExample', 'for example: billing/invoices')}
              onChange={(event) => change({ cell: event.target.value })}
            />
            <datalist id={`${id}-cells`}>
              {cells.map((cell) => (
                <option key={cell.value} value={cell.value} />
              ))}
            </datalist>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-body`}>{t('aero.knowledge.body', 'Text (Markdown)')}</Label>
            <Textarea
              id={`${id}-body`}
              className="max-h-80 min-h-32 scrollbar-sleek"
              value={draft.body}
              required
              disabled={busy}
              onChange={(event) => change({ body: event.target.value })}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <ChoiceField
              label={t('aero.knowledge.filterType', 'Type')}
              value={draft.type}
              known={AERO_ITEM_TYPES}
              disabled={busy}
              nameOf={(value) => aeroNoteTypeLabel(t, value)}
              onChange={(type) => change({ type })}
            />
            <ChoiceField
              label={t('aero.knowledge.source', 'Source')}
              value={draft.provenance}
              known={AERO_PROVENANCES}
              disabled={busy}
              nameOf={(value) => aeroProvenanceLabel(t, value)}
              onChange={(provenance) => change({ provenance })}
            />
          </div>
          <ChoiceField
            label={t('aero.knowledge.lifetime', 'Lifetime')}
            value={draft.decay}
            known={AERO_DECAYS}
            disabled={busy}
            nameOf={(value) => aeroDecayLabel(t, value)}
            onChange={(decay) => change({ decay })}
          />
          <div className="space-y-1">
            <Label htmlFor={`${id}-tags`}>
              {t('aero.knowledge.tags', 'Tags, separated by commas')}
            </Label>
            <Input
              id={`${id}-tags`}
              value={tags}
              disabled={busy}
              onChange={(event) => setTags(event.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-evidence`}>
              {t('aero.knowledge.evidenceHelp', 'Evidence: a file, link or command that shows it')}
            </Label>
            <Input
              id={`${id}-evidence`}
              value={draft.evidence}
              maxLength={4000}
              disabled={busy}
              onChange={(event) => change({ evidence: event.target.value })}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm break-words text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              {t('aero.knowledge.cancel', 'Cancel')}
            </Button>
            <Button type="submit" disabled={busy || !ready}>
              {t('aero.knowledge.save', 'Save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
