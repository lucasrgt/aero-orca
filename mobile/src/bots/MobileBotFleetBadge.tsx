import { View } from 'react-native'
import { Anchor, Compass } from 'lucide-react-native'
import type { BotRole } from '../../../src/shared/bots/bot-fleet-role'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'

/** Subtle nautical glyph rendered beside an Admiral or Territory Captain name. */
export function MobileBotFleetBadge({ role }: { role: BotRole }) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const label =
    role === 'admiral' ? t('bots.fleet.admiral', 'Admiral') : t('bots.fleet.captain', 'Captain')
  const Icon = role === 'admiral' ? Anchor : Compass
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={styles.fleetBadge}>
      <Icon size={12} color={colors.textMuted} />
    </View>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  fleetBadge: { flexShrink: 0, opacity: 0.8 }
}))
