// Fork: fleet groups, when any bot has one, replace upstream's bot folders in the Bots tab.
import type { ComponentProps } from 'react'
import { View } from 'react-native'
import { normalizeBotProjectKey } from '../../../../src/shared/bots/bot-project-groups'
import { spacing } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import { homeListStylesSheet } from '../home-list-styles'
import { MobileHomeBotProjectRows, useCollapsedBotProjects } from './MobileHomeBotProjectRows'
import { MobileHomeBotList } from './MobileHomeBotRow'

export function MobileHomeFleetOrBotList(props: ComponentProps<typeof MobileHomeBotList>) {
  const list = useThemedStyles(homeListStylesSheet)
  const projects = useCollapsedBotProjects()
  const fleet = props.rows.some(
    (row) => row.kind === 'bot' && normalizeBotProjectKey(row.bot.project) !== null
  )
  if (!fleet) {
    return <MobileHomeBotList {...props} />
  }
  return (
    <View style={[list.group, { marginTop: spacing.sm }]}>
      <MobileHomeBotProjectRows
        rows={props.rows}
        grouped
        projects={projects}
        onOpen={props.onOpen}
      />
    </View>
  )
}
