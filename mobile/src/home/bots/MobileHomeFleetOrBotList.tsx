// Fork: fleet groups, when any bot has one, replace upstream's bot folders in the Bots tab.
import { type ComponentProps, useMemo } from 'react'
import { normalizeBotProjectKey } from '../../../../src/shared/bots/bot-project-key'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import { useHeldListOrder } from '../tabs/use-list-order-hold'
import type { HomeBotRow } from './home-bot-rows'
import { MobileHomeBotProjectRows, useCollapsedBotProjects } from './MobileHomeBotProjectRows'
import { sameNameKeys } from './MobileHomeBotRow'
import { MobileHomeBotsList } from './MobileHomeBotsList'

type ListProps = ComponentProps<typeof MobileHomeBotsList>

const NO_FOLDERS: ListProps['folders'] = []
const botRowKey = (row: HomeBotRow) => row.key

export function MobileHomeFleetOrBotList(props: ListProps) {
  const fleet = props.rows.some(
    (row) => row.kind === 'bot' && normalizeBotProjectKey(row.bot.project) !== null
  )
  return fleet ? <FleetList {...props} /> : <MobileHomeBotsList {...props} />
}

/** Pins and Needs you as upstream draws them, then every other bot under its fleet group. */
function FleetList(props: ListProps) {
  const t = useMobileTranslation()
  const projects = useCollapsedBotProjects()
  const { rows, asks, places, narrowed } = props
  const { top, rest } = useMemo(() => {
    const isTop = (row: HomeBotRow) => !narrowed && (places.has(row.key) || asks.has(row.key))
    return { top: rows.filter(isTop), rest: rows.filter((row) => !isTop(row)) }
  }, [rows, asks, places, narrowed])
  const held = useHeldListOrder(rest, botRowKey, props.holdOrder)
  const named = useMemo(() => sameNameKeys(rows), [rows])
  return (
    <>
      {top.length > 0 ? (
        <MobileHomeBotsList {...props} rows={top} listedRows={top} folders={NO_FOLDERS} />
      ) : null}
      {(top.length > 0 || (props.underInvites && !narrowed)) && rest.length > 0 ? (
        <MobileHomeSectionHeading
          prominent
          title={t('home.bots.allBots', 'All bots')}
          first={false}
        />
      ) : null}
      <MobileHomeBotProjectRows
        rows={held}
        asks={asks}
        askingBotIds={props.askingBotIds}
        nameComputer={named}
        places={places}
        marksPin={narrowed}
        projects={projects}
        onPin={props.onPin}
        onOpen={props.onOpen}
      />
    </>
  )
}
