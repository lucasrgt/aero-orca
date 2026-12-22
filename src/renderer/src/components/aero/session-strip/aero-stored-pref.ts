export type AeroStoredPref<T> = {
  read: () => T
  write: (value: T) => void
  subscribe: (listener: () => void) => () => void
}

/** A small localStorage choice shared by this app's windows; `read` returns one value per stored text. */
export function createAeroStoredPref<T>(
  key: string,
  parse: (stored: string | null) => T,
  format: (value: T) => string
): AeroStoredPref<T> {
  const listeners = new Set<() => void>()
  // Holds the choice when storage refuses it, so it still works this session.
  let unsaved: string | null = null
  let last: { stored: string | null; value: T } | null = null
  const stored = (): string | null => {
    if (unsaved !== null) {
      return unsaved
    }
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  }
  return {
    read: () => {
      const text = stored()
      if (!last || last.stored !== text) {
        last = { stored: text, value: parse(text) }
      }
      return last.value
    },
    write: (value) => {
      const text = format(value)
      try {
        localStorage.setItem(key, text)
        unsaved = null
      } catch {
        unsaved = text
      }
      for (const listener of listeners) {
        listener()
      }
    },
    subscribe: (listener) => {
      listeners.add(listener)
      const onStorage = (event: StorageEvent): void => {
        if (event.key === key) {
          listener()
        }
      }
      window.addEventListener('storage', onStorage)
      return () => {
        listeners.delete(listener)
        window.removeEventListener('storage', onStorage)
      }
    }
  }
}
