// Fork: the Bots section's rows with a header per fleet group, and the fleet line beside a group's bots.
import { useMemo, type ComponentProps, type ReactNode, type RefCallback } from 'react'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  botProjectCollapseKey,
  buildBotSidebarRows,
  type BotSidebarVirtualRow
} from '../../../../shared/bots/bot-project-groups'
import { normalizeBotProjectKey } from '../../../../shared/bots/bot-project-key'
import { BotProjectHeaderRow } from './BotFleetGroupPicker'
import { BotFleetChildFrame } from './BotFleetRolePicker'
import { BotSidebarVirtualRows } from './sidebar/rows/BotSidebarVirtualRows'

type GroupableEntry = Parameters<typeof buildBotSidebarRows>[0][number]

/** Fleet groups show when grouping by project and some bot has one; they replace upstream's folders. */
export function useBotSidebarFleetGroups(
  savedEntries: readonly { kind: string; bot?: { project?: string | null } }[],
  scoped: boolean
): boolean {
  const groupBy = useAppStoreKey('botSidebarView', (view) => view.groupBy ?? 'project')
  return (
    !scoped &&
    groupBy === 'project' &&
    savedEntries.some(
      (entry) => entry.kind === 'bot' && normalizeBotProjectKey(entry.bot?.project) !== null
    )
  )
}

/** `drawnEntries` is the bots as drawn, so a range selection and Previous/Next follow the groups. */
export function useBotSidebarProjectRows<E extends GroupableEntry>(
  entries: readonly E[],
  windowScoped: boolean
): { rows: BotSidebarVirtualRow<E>[]; drawnEntries: readonly E[]; grouped: boolean } {
  const collapsedGroups = useAppStoreKey('collapsedGroups')
  const groupBy = useAppStoreKey('botSidebarView', (view) => view.groupBy ?? 'project')
  return useMemo(() => {
    const { rows, grouped } = buildBotSidebarRows(
      entries,
      windowScoped ? 'none' : groupBy,
      collapsedGroups
    )
    return {
      rows,
      grouped,
      drawnEntries: grouped
        ? rows.flatMap((row) => (row.kind === 'entry' ? [row.entry] : []))
        : entries
    }
  }, [entries, windowScoped, groupBy, collapsedGroups])
}

type VirtualRowsProps = ComponentProps<typeof BotSidebarVirtualRows>

/** The virtual list, with each group's header and fleet line drawn around `renderEntry`'s rows;
 *  upstream's plain list of `entries` while the fleet isn't grouped. */
export function BotSidebarProjectRows<
  E extends { id: string; kind?: string },
  F extends GroupableEntry & E
>({
  entries,
  fleet,
  onNewBot,
  renderEntry,
  ...list
}: Omit<VirtualRowsProps, 'entries' | 'renderEntry'> & {
  entries: readonly E[]
  fleet: { grouped: boolean; rows: readonly BotSidebarVirtualRow<F>[] }
  onNewBot: (project: string) => void
  renderEntry: (
    entry: E,
    index: number,
    fallback: ReactNode,
    previewRef?: RefCallback<HTMLDivElement>
  ) => ReactNode
}): React.JSX.Element {
  const repos = useAppStoreKey('repos')
  if (!fleet.grouped) {
    return <BotSidebarVirtualRows {...list} entries={entries} renderEntry={renderEntry} />
  }
  return (
    <BotSidebarVirtualRows
      {...list}
      entries={fleet.rows}
      renderEntry={(row, _index, fallback, previewRef) => {
        if (row.kind === 'project-header') {
          const { kind: _kind, id: _id, ...header } = row
          return (
            <BotProjectHeaderRow
              {...header}
              repos={repos}
              onToggle={() =>
                appStoreActions.toggleCollapsedGroup(botProjectCollapseKey(row.projectKey))
              }
              onNewBot={onNewBot}
            />
          )
        }
        const node = renderEntry(row.entry, row.originalIndex, fallback, previewRef)
        return row.fleetChild ? (
          <BotFleetChildFrame position={row.fleetChild}>{node}</BotFleetChildFrame>
        ) : (
          node
        )
      }}
    />
  )
}
