// Fork: the Bots section's rows with a header per fleet group, and the fleet line beside a group's bots.
import { useMemo, type ComponentProps, type ReactNode } from 'react'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  botProjectCollapseKey,
  buildBotSidebarRows,
  type BotSidebarVirtualRow
} from '../../../../shared/bots/bot-project-groups'
import { BotProjectHeaderRow } from './BotFleetGroupPicker'
import { BotFleetChildFrame } from './BotFleetRolePicker'
import { BotSidebarVirtualRows } from './BotSidebarVirtualRows'

type GroupableEntry = Parameters<typeof buildBotSidebarRows>[0][number]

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
      drawnEntries: rows.flatMap((row) => (row.kind === 'entry' ? [row.entry] : []))
    }
  }, [entries, windowScoped, groupBy, collapsedGroups])
}

type VirtualRowsProps = ComponentProps<typeof BotSidebarVirtualRows>

/** The virtual list, with each group's header and fleet line drawn around `renderEntry`'s rows. */
export function BotSidebarProjectRows<E extends GroupableEntry>({
  rows,
  onNewBot,
  renderEntry,
  ...list
}: Omit<VirtualRowsProps, 'entries' | 'renderEntry'> & {
  rows: readonly BotSidebarVirtualRow<E>[]
  onNewBot: (project: string) => void
  renderEntry: (entry: E, index: number) => ReactNode
}): React.JSX.Element {
  const repos = useAppStoreKey('repos')
  return (
    <BotSidebarVirtualRows
      {...list}
      entries={rows}
      renderEntry={(row) => {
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
        const node = renderEntry(row.entry, row.originalIndex)
        return row.fleetChild ? (
          <BotFleetChildFrame position={row.fleetChild}>{node}</BotFleetChildFrame>
        ) : (
          node
        )
      }}
    />
  )
}
