import { useMemo, useState } from 'react'
import { Maximize, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type {
  AeroKnowledgeEdge,
  AeroKnowledgeRow
} from '../../../../../shared/aero/aero-knowledge-panel'
import { REPO_COLORS } from '../../../../../shared/repository/appearance/repo-badge-color'
import { aeroMapArea, layoutAeroKnowledgeMap } from './aero-knowledge-map-layout'
import { aeroLinkLabel, aeroNoteTypeLabel } from './aero-knowledge-labels'
import { roomForAeroMapNames, type AeroMapName } from './aero-map-names'
import { useAeroMapView } from './use-aero-map-view'

// The first one is the neutral gray that lines use.
const AREA_COLORS = REPO_COLORS.slice(1)
const LINES: Record<string, { stroke: string; dash?: string }> = {
  depends_on: { stroke: 'var(--chart-2)' },
  references: { stroke: 'var(--muted-foreground)' },
  replaces: { stroke: 'var(--destructive)', dash: '6 4' },
  duplicates: { stroke: 'var(--status-warning)', dash: '2 3' }
}
const MAX_NAME = 26

function shorten(title: string): string {
  return title.length > MAX_NAME ? `${title.slice(0, MAX_NAME - 1)}…` : title
}

/** AF's constellation: notes as stars grouped by area, linked by their relations. */
export function AeroKnowledgeMap({
  rows,
  edges,
  onOpen
}: {
  rows: AeroKnowledgeRow[]
  edges: AeroKnowledgeEdge[]
  onOpen: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const points = useMemo(() => layoutAeroKnowledgeMap(rows, edges), [rows, edges])
  const { attach, ready, size, place, zoomBy, reset, dragged, reveal, handlers } =
    useAeroMapView(points)
  const [active, setActive] = useState<string | null>(null)
  const areas = [...new Set(rows.map(({ cell }) => aeroMapArea(cell)))].sort()
  const colorOf = (cell: string): string =>
    AREA_COLORS[areas.indexOf(aeroMapArea(cell)) % AREA_COLORS.length]
  const stars = rows.map((row) => ({
    row,
    ...place(points.get(row.id) ?? { x: 0, y: 0 }),
    radius: Math.min(11, 4 + row.links * 0.75)
  }))
  const nameOf = ({ row, x, y, radius }: (typeof stars)[number]): AeroMapName => ({
    key: row.id,
    text: shorten(row.title),
    x,
    y: y + radius + 12,
    area: false
  })
  const names = roomForAeroMapNames(
    [
      ...areas.map((area) => {
        const top = stars
          .filter(({ row }) => aeroMapArea(row.cell) === area)
          .reduce((a, b) => (b.y < a.y ? b : a))
        return { key: `area ${area}`, text: area, x: top.x, y: top.y - 14, area: true }
      }),
      ...stars.toSorted((a, b) => b.row.links - a.row.links).map(nameOf)
    ],
    stars,
    size.width
  )
  const pointed = stars.find(({ row }) => row.id === active)
  const shown = pointed?.row
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-sleek">
      <div
        ref={attach}
        className="relative min-h-64 flex-1 cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing"
        {...handlers}
      >
        {ready && (
          <svg width={size.width} height={size.height} className="absolute inset-0">
            {edges.map(({ from, to, kind, inferred }) => {
              const a = points.get(from)
              const b = points.get(to)
              if (!a || !b) {
                return null
              }
              const line = LINES[kind] ?? LINES.references
              const [start, end] = [place(a), place(b)]
              const touched = active === from || active === to
              return (
                <line
                  key={`${from} ${to} ${kind}`}
                  x1={start.x}
                  y1={start.y}
                  x2={end.x}
                  y2={end.y}
                  stroke={line.stroke}
                  strokeDasharray={line.dash}
                  strokeWidth={touched ? 2 : 1}
                  opacity={touched ? 1 : inferred ? 0.35 : 0.75}
                />
              )
            })}
            {stars.map(({ row, x, y, radius }) => {
              const color = colorOf(row.cell)
              return (
                <g
                  key={row.id}
                  role="button"
                  tabIndex={0}
                  aria-label={[
                    row.title,
                    row.cell,
                    ...(row.retired ? [t('aero.knowledge.retired', 'Replaced')] : []),
                    ...(row.stale && !row.retired ? [t('aero.knowledge.stale', 'Check again')] : [])
                  ].join(' · ')}
                  className="group cursor-pointer outline-none"
                  opacity={row.retired ? 0.35 : 1}
                  transform={`translate(${x} ${y})`}
                  onPointerEnter={() => setActive(row.id)}
                  onPointerLeave={() => setActive(null)}
                  onFocus={(event) => {
                    setActive(row.id)
                    if (event.currentTarget.matches(':focus-visible')) {
                      reveal({ x, y })
                    }
                  }}
                  onBlur={() => setActive(null)}
                  onClick={(event) => {
                    // Assistive technology clicks without a pointer, so an earlier drag says nothing.
                    if (event.detail === 0 || !dragged()) {
                      onOpen(row.id)
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onOpen(row.id)
                    }
                  }}
                >
                  <circle r={radius * 1.8} fill={color} opacity={0.18} />
                  <circle
                    r={radius}
                    fill={color}
                    stroke={row.stale && !row.retired ? 'var(--status-warning)' : 'none'}
                    strokeWidth={2}
                  />
                  <circle
                    r={radius + 4}
                    fill="none"
                    stroke="var(--ring)"
                    strokeWidth={2}
                    className="opacity-0 group-focus-visible:opacity-100"
                  />
                </g>
              )
            })}
            {[
              ...names.filter(({ key }) => key !== active),
              ...(pointed ? [nameOf(pointed)] : [])
            ].map((name) => (
              <text
                key={name.key}
                x={name.x}
                y={name.y}
                textAnchor="middle"
                strokeWidth={3}
                className={cn(
                  'pointer-events-none stroke-background text-2xs [paint-order:stroke]',
                  name.area || name.key === active
                    ? 'fill-foreground font-medium'
                    : 'fill-muted-foreground'
                )}
              >
                {name.text}
              </text>
            ))}
          </svg>
        )}
        <div className="absolute top-2 right-2 flex flex-col gap-1">
          <Button
            size="icon-xs"
            variant="outline"
            aria-label={t('aero.knowledge.map.zoomIn', 'Zoom in')}
            onClick={() => zoomBy(1.5)}
          >
            <ZoomIn />
          </Button>
          <Button
            size="icon-xs"
            variant="outline"
            aria-label={t('aero.knowledge.map.zoomOut', 'Zoom out')}
            onClick={() => zoomBy(1 / 1.5)}
          >
            <ZoomOut />
          </Button>
          <Button
            size="icon-xs"
            variant="outline"
            aria-label={t('aero.knowledge.map.fit', 'Show the whole map')}
            onClick={reset}
          >
            <Maximize />
          </Button>
        </div>
      </div>
      <div className="space-y-1 border-t border-border p-2 text-2xs text-muted-foreground">
        <p className="line-clamp-2 min-h-8 text-foreground">
          {shown
            ? `${shown.title} · ${shown.cell} · ${aeroNoteTypeLabel(t, shown.type)}`
            : t('aero.knowledge.map.hint', 'Point at a star to see its note, click to open it.')}
        </p>
        <ul className="flex flex-wrap gap-x-3 gap-y-1">
          {Object.entries(LINES).map(([kind, line]) => (
            <li key={kind} className="flex items-center gap-1">
              <svg width="16" height="4" aria-hidden="true">
                <line
                  x2="16"
                  y1="2"
                  y2="2"
                  stroke={line.stroke}
                  strokeDasharray={line.dash}
                  strokeWidth={2}
                />
              </svg>
              {aeroLinkLabel(t, kind, 'out')}
            </li>
          ))}
          <li className="flex items-center gap-1">
            <span className="size-2 rounded-full border-2 border-status-warning" />
            {t('aero.knowledge.stale', 'Check again')}
          </li>
        </ul>
      </div>
    </div>
  )
}
