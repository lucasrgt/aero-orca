import { ChevronDown, ChevronUp } from 'lucide-react'
import { useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAeroPolledStatus } from './use-aero-polled-status'

/** Which project Autopilot serves first; with fewer than two there is nothing to order. */
export function AeroProjectOrder(): React.JSX.Element | null {
  const t = useTranslate()
  const {
    status: projects,
    saving,
    error,
    save
  } = useAeroPolledStatus(useCallback(() => window.api.aeroAutonomy.projectOrder(), []))
  if (!error && (projects?.length ?? 0) < 2) {
    return null
  }
  const move = (from: number, to: number) => {
    const paths = (projects ?? []).map(({ path }) => path)
    paths.splice(to, 0, ...paths.splice(from, 1))
    void save(() => window.api.aeroAutonomy.setProjectOrder({ paths }))
  }
  return (
    <section
      className="space-y-2 rounded-md border border-border p-2"
      aria-label={t('aero.projectOrder.title', 'Project order')}
    >
      <h4 className="text-[13px] font-medium">{t('aero.projectOrder.title', 'Project order')}</h4>
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.projectOrder.explain',
          'Autopilot looks at the top project first. This only orders what may already run: each project keeps its own permissions, limits and cards to confirm.'
        )}
      </p>
      <ol className="space-y-1">
        {projects?.map(({ path, name }, index) => (
          <li key={path} className="flex items-center gap-1 text-xs" title={path}>
            <span className="w-5 shrink-0 text-muted-foreground tabular-nums">{index + 1}.</span>
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={saving || index === 0}
              aria-label={t('aero.projectOrder.up', 'Move {{name}} up', { name })}
              onClick={() => move(index, index - 1)}
            >
              <ChevronUp />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={saving || index === projects.length - 1}
              aria-label={t('aero.projectOrder.down', 'Move {{name}} down', { name })}
              onClick={() => move(index, index + 1)}
            >
              <ChevronDown />
            </Button>
          </li>
        ))}
      </ol>
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
