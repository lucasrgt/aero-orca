import { useEffect, useEffectEvent, useId, useRef } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'

// A cold agent check takes seconds on a busy machine; opening the dialog early would bring back the prompt.
const READY_TIMEOUT_MS = 20_000
const NOTICE_DELAY_MS = 400

/** Submits a dialog-less create once its defaults settle; whatever still needs the user opens the dialog. */
export function useAeroDirectCreate({
  enabled,
  ready,
  needsInput,
  create,
  openDialog
}: {
  enabled: boolean
  ready: boolean
  needsInput: boolean
  create: () => Promise<void>
  /** Does nothing once the create has settled. */
  openDialog: () => void
}): void {
  const submitted = useRef(false)
  const noticeId = useId()
  const submit = useEffectEvent(async () => {
    await create()
    openDialog()
  })
  const showDialog = useEffectEvent(openDialog)
  useEffect(() => {
    if (!enabled || submitted.current) {
      return
    }
    if (needsInput) {
      submitted.current = true
      showDialog()
    } else if (ready) {
      submitted.current = true
      void submit()
    }
  }, [enabled, needsInput, ready])
  useEffect(() => {
    if (!enabled) {
      return
    }
    const timer = setTimeout(() => {
      if (!submitted.current) {
        submitted.current = true
        showDialog()
      }
    }, READY_TIMEOUT_MS)
    const notice = setTimeout(
      () =>
        toast.loading(translate('aero.newChat.preparing', 'Getting your workspace ready…'), {
          id: noticeId
        }),
      NOTICE_DELAY_MS
    )
    return () => {
      clearTimeout(timer)
      clearTimeout(notice)
      toast.dismiss(noticeId)
    }
  }, [enabled, noticeId])
}
