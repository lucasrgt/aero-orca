import { useTranslate } from '@/i18n/use-translate'

/** Names the files of one note that hold different text, as when an old file could not be removed. */
export function AeroSplitNoteWarning({ files }: { files: string[] }): React.JSX.Element {
  const t = useTranslate()
  const [shown, ...others] = files
  return (
    <div role="alert" className="space-y-1 text-xs text-destructive">
      <p>
        {t(
          'aero.knowledge.splitHelp',
          'An older or different copy of this note could not be removed. Until you delete it by hand, the note cannot be saved or deleted.'
        )}
      </p>
      <p className="break-all">
        {t('aero.knowledge.splitShown', 'Shown here: {{value0}}', { value0: shown })}
      </p>
      <ul>
        {others.map((file) => (
          <li key={file} className="break-all">
            {t('aero.knowledge.splitOther', 'Other copy: {{value0}}', { value0: file })}
          </li>
        ))}
      </ul>
    </div>
  )
}
