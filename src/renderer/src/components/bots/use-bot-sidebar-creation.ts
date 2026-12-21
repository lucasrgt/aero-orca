import { useState } from 'react'

/** The Bots section's + menu and its New bot or Import dialog; a New bot opened from a fleet
 *  group's header starts in that group. */
export function useBotSidebarCreation(): {
  creation: 'new' | 'import' | null
  setCreation: (creation: 'new' | 'import' | null) => void
  newBotProject: string | undefined
  newMenuOpen: boolean
  setNewMenuOpen: (open: boolean) => void
  openNewBot: (project?: string) => void
} {
  const [creation, setCreation] = useState<'new' | 'import' | null>(null)
  const [newBotProject, setNewBotProject] = useState<string | undefined>(undefined)
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const openNewBot = (project?: string): void => {
    setNewMenuOpen(false)
    setNewBotProject(project)
    setCreation('new')
  }
  return { creation, setCreation, newBotProject, newMenuOpen, setNewMenuOpen, openNewBot }
}
