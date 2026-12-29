import { Text } from 'react-native'
import { Monitor } from 'lucide-react-native'
import type { NativeChatBotCardValues } from '../../../../../../src/shared/native-chat/bot-cards/native-chat-bot-card-kind'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { CHAT_CARD_ICON, chatCardTextType } from '../kit/mobile-native-chat-card-layout'
import { MobileNativeChatCard } from '../kit/MobileNativeChatCard'

export function MobileBotScreenCard({
  directive,
  fontScale = 1
}: {
  directive: NativeChatBotCardValues['screen']
  fontScale?: number
}): React.JSX.Element {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const title = directive.title ?? directive.sandbox ?? t('chat.botCards.screen.title', 'PC screen')
  return (
    <MobileNativeChatCard
      icon={<Monitor size={CHAT_CARD_ICON} strokeWidth={2} color={colors.textMuted} />}
      title={title}
      text={t('chat.botCards.screen.desktopOnly', 'Open in desktop Orca')}
      later={null}
      fontScale={fontScale}
      testID="bot-screen-card"
    >
      {directive.reason ? (
        <Text style={[styles.reason, chatCardTextType(fontScale)]}>{directive.reason}</Text>
      ) : null}
    </MobileNativeChatCard>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  reason: { color: colors.textSecondary }
}))
