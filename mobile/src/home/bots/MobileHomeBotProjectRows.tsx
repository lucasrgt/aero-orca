import { memo, useCallback, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { ChevronDown, ChevronRight, Folder } from 'lucide-react-native'
import {
  botProjectCollapseKey,
  buildBotSidebarRows
} from '../../../../src/shared/bots/bot-project-groups'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { feedback, spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { botFaceState } from './MobileHomeBotFace'
import { MobileHomeBotListRow, type HomeBotAskLine } from './MobileHomeBotListRow'
import type { HomeBotPlaces } from './home-bot-pins'
import type { HomeBotRow } from './home-bot-rows'
import type { HomeBotPinHandlers } from './use-home-bot-pins'

/** Which projects of the Bots list are folded, shared by every computer's section. */
export function useCollapsedBotProjects(): {
  collapsed: ReadonlySet<string>
  toggle: (collapseKey: string) => void
} {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = useCallback((key: string) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(key)) {
        next.add(key)
      }
      return next
    })
  }, [])
  return { collapsed, toggle }
}

/** Project-grouped Bots list for Mobile Home: global Admirals pinned on top, then collapsible projects. */
export const MobileHomeBotProjectRows = memo(function MobileHomeBotProjectRows(props: {
  rows: readonly HomeBotRow[]
  asks: ReadonlyMap<string, HomeBotAskLine>
  askingBotIds: ReadonlySet<string>
  /** Keys of the rows whose line names their computer. */
  nameComputer: ReadonlySet<string>
  places: HomeBotPlaces
  marksPin: boolean
  onPin: HomeBotPinHandlers
  projects: ReturnType<typeof useCollapsedBotProjects>
  onOpen: (row: HomeBotRow, paneKey?: string) => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const virtualRows = useMemo(
    () =>
      buildBotSidebarRows(
        props.rows.map((row) =>
          row.kind === 'bot'
            ? { id: row.key, kind: 'bot' as const, bot: row.bot, row }
            : { id: row.key, kind: 'group' as const, row }
        ),
        'project',
        props.projects.collapsed
      ).rows,
    [props.rows, props.projects.collapsed]
  )

  return virtualRows.map((item, index) => {
    if (item.kind === 'project-header') {
      const Chevron = item.collapsed ? ChevronRight : ChevronDown
      const title = item.label ?? t('bots.project.general', 'General')
      return (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          accessibilityState={{ expanded: !item.collapsed }}
          onPress={() => props.projects.toggle(botProjectCollapseKey(item.projectKey))}
          style={({ pressed }) => [
            styles.header,
            index > 0 && styles.headerGap,
            item.afterGlobalAdmiral && styles.afterGlobalAdmiral,
            pressed && styles.pressed
          ]}
        >
          <Folder size={13} color={colors.textMuted} />
          <Text numberOfLines={1} style={styles.title}>
            {title}
          </Text>
          <Chevron size={13} color={colors.textMuted} />
          <Text style={styles.count}>{item.count}</Text>
        </Pressable>
      )
    }
    const { row } = item.entry
    return (
      <MobileHomeBotListRow
        key={item.id}
        row={row}
        state={botFaceState(row, props.askingBotIds)}
        ask={props.asks.get(row.key)}
        nameComputer={props.nameComputer.has(row.key)}
        place={props.places.get(row.key)}
        marksPin={props.marksPin}
        nested={
          !item.fleetChild
            ? undefined
            : item.fleetChild === 'last' || item.fleetChild === 'only'
              ? 'last'
              : 'middle'
        }
        onPin={props.onPin}
        onOpen={props.onOpen}
      />
    )
  })
})

const stylesSheet = themedStyleSheet((colors) => ({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle
  },
  headerGap: {
    marginTop: spacing.sm
  },
  afterGlobalAdmiral: {
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle
  },
  title: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted
  },
  count: {
    marginLeft: 'auto',
    fontSize: 11,
    color: colors.textMuted
  },
  pressed: { opacity: feedback.pressedOpacity }
}))
