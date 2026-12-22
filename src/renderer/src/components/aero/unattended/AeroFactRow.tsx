import { useTranslate } from '@/i18n/use-translate'

/** One named value; `code` keeps text that would run, or that has no name of its own here, exact. */
export function AeroFactRow({
  name,
  code = false,
  changed = false,
  children
}: {
  name: string
  code?: boolean
  changed?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="grid grid-cols-[9rem_minmax(0,1fr)] gap-2">
      <dt className="text-muted-foreground [overflow-wrap:anywhere]">{name}</dt>
      <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">
        {code ? <code>{children}</code> : children}
        {changed && <AeroChangedMark />}
      </dd>
    </div>
  )
}

export function AeroChangedMark(): React.JSX.Element {
  const t = useTranslate()
  return (
    <span className="ml-1.5 font-medium text-status-warning-text">
      {t('aero.unattended.changed', '(changed)')}
    </span>
  )
}
