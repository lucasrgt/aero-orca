import { useState } from 'react'

/** The Bots section's New bot menu and dialog; `project` is the fleet group picked at first. */
export function useNewBotOpening(): {
  newBot: { project?: string } | null
  openNewBot: (project?: string) => void
  closeNewBot: () => void
  newMenuOpen: boolean
  setNewMenuOpen: (open: boolean) => void
} {
  const [newBot, setNewBot] = useState<{ project?: string } | null>(null)
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  return {
    newBot,
    openNewBot: (project) => {
      setNewMenuOpen(false)
      setNewBot({ project })
    },
    closeNewBot: () => setNewBot(null),
    newMenuOpen,
    setNewMenuOpen
  }
}
