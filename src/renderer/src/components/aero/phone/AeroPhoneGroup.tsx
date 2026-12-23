import { useEffect, useState } from 'react'
import type React from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { Button } from '@/components/ui/button'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsRow } from '../../settings/form-controls/SettingsFormControls'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import type { AeroPhoneState } from '../../../../../shared/aero/aero-phone'
import { AERO_PHONE_ANCHOR } from './aero-phone-search'

const OFF = 'off'

/** Settings > General: which connected Telegram bot also answers Aero's commands. */
export function AeroPhoneGroup(): React.JSX.Element {
  const t = useTranslate()
  const [state, setState] = useState<AeroPhoneState | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    void window.api.aeroPhone
      .get()
      .then((saved) => live && setState(saved))
      .catch(() => live && setState({ bots: [], chosen: null }))
    return () => {
      live = false
    }
  }, [])

  const choose = async (value: string): Promise<void> => {
    setBusy(true)
    try {
      setState(await window.api.aeroPhone.choose(value === OFF ? null : value))
    } catch (error) {
      toast.error(t('aero.phone.failed', 'Could not change Aero on Telegram'), {
        description: error instanceof Error ? error.message : String(error)
      })
    }
    setBusy(false)
  }

  const label = t('aero.phone.bot', 'Bot that answers for Aero')
  const waiting = state !== null && state.bots.length === 0
  return (
    <SettingsGroup id={AERO_PHONE_ANCHOR} title={t('aero.phone.title', 'Aero on Telegram')}>
      <SettingsRow
        label={label}
        description={
          waiting
            ? t(
                'aero.phone.connectFirst',
                'Connect a bot to Telegram first: in Bots, open a bot’s connectors, add Telegram and send it the pair code from your phone.'
              )
            : t(
                'aero.phone.description',
                'It sends you new decisions, notes and quota alerts, and takes /inbox, /run, /routines, /agents, /ws, /ask and /stop. While on, it answers only you, in your private chat: it ignores groups and people you shared it with. Names, titles, summaries and answers from your projects pass through Telegram, and /ask uses Claude quota.'
              )
        }
        control={
          waiting ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => appStoreActions.openSettingsTarget({ pane: 'bots', repoId: null })}
            >
              {t('aero.phone.openBots', 'Open Bots')}
            </Button>
          ) : (
            <Select
              value={state?.chosen ?? OFF}
              disabled={busy || state === null}
              onValueChange={(value) => void choose(value)}
            >
              <SelectTrigger size="sm" className="w-52 max-w-full" aria-label={label}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={OFF}>{t('aero.phone.off', 'Off')}</SelectItem>
                {state?.bots.map((bot) => (
                  <SelectItem key={bot.telegramBotId} value={bot.telegramBotId}>
                    @{bot.botUsername}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )
        }
      />
    </SettingsGroup>
  )
}
