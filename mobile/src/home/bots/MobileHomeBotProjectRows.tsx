import { memo, useCallback, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { ChevronDown, ChevronRight, Folder } from 'lucide-react-native'
import {
  botProjectCollapseKey,
  buildBotSidebarRows
} from '../../../../src/shared/bots/bot-project-groups'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { feedback, spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { MobileHomeBotRow } from './MobileHomeBotRow'
import type { HomeBotRow } from './home-bot-rows'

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
  /** It sits on Feed's grouped panel, which its status ring matches. */
  grouped?: boolean
  projects: ReturnType<typeof useCollapsedBotProjects>
  onOpen: (row: HomeBotRow) => void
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
    const prev = virtualRows[index - 1]
    const showDivider =
      prev?.kind === 'entry' && !(item.fleetChild === 'first' || item.fleetChild === 'only')
    const rowEl = (
      <MobileHomeBotRow
        key={item.id}
        row={item.entry.row}
        divider={showDivider}
        grouped={props.grouped}
        onOpen={props.onOpen}
      />
    )
    if (!item.fleetChild) {
      return rowEl
    }
    return (
      <View key={item.id} style={styles.fleetChildWrap}>
        <View
          pointerEvents="none"
          style={[
            styles.fleetChildRail,
            (item.fleetChild === 'first' || item.fleetChild === 'only') &&
              styles.fleetChildRailStart,
            (item.fleetChild === 'last' || item.fleetChild === 'only') && styles.fleetChildRailEnd
          ]}
        />
        {rowEl}
      </View>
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
  fleetChildWrap: {
    position: 'relative',
    paddingLeft: 16
  },
  fleetChildRail: {
    position: 'absolute',
    left: 20,
    top: 0,
    bottom: 0,
    width: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle
  },
  fleetChildRailStart: {
    top: 4
  },
  fleetChildRailEnd: {
    bottom: 10
  },
  pressed: { opacity: feedback.pressedOpacity }
}))
