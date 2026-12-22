import { useTranslate } from '@/i18n/use-translate'

export function AeroNotSandboxNote(): React.JSX.Element {
  const t = useTranslate()
  return (
    <p className="text-xs text-muted-foreground">
      {t(
        'aero.unattended.notSandbox',
        'This is not a sandbox: the agent runs as you on this computer. It starts without your GitHub, Git and SSH logins, and the app itself pushes and opens the PR, but it could still look for keys and logins stored in your user account.'
      )}
    </p>
  )
}
