import { useState } from 'react'

export type AeroKnowledgeLens = 'list' | 'map'

const STORAGE_KEY = 'aero.knowledgeLens.v1'

function read(): AeroKnowledgeLens {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'map' ? 'map' : 'list'
  } catch {
    return 'list'
  }
}

export function useAeroKnowledgeLens(): [AeroKnowledgeLens, (lens: AeroKnowledgeLens) => void] {
  const [lens, setLens] = useState(read)
  return [
    lens,
    (next) => {
      setLens(next)
      try {
        window.localStorage.setItem(STORAGE_KEY, next)
      } catch {
        // The choice still holds until the panel closes.
      }
    }
  ]
}
