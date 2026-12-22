import { englishTranslate, type CopyTranslate } from '../../shared/i18n/english-translate'

let translator: CopyTranslate = englishTranslate

/** The desktop app supplies the user's language; a headless runtime keeps English. */
export function setAeroTranslator(next: CopyTranslate): void {
  translator = next
}

export const translate: CopyTranslate = (key, fallback, values) => translator(key, fallback, values)
