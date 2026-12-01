import { CLAUDE_AUTH_ENV_VARS } from '../../claude-accounts/runtime-auth/environment'

const KEPT_ANTHROPIC =
  /^ANTHROPIC_(MODEL|DEFAULT_MODEL|SMALL_FAST_MODEL|BETAS|LOG|(CUSTOM_MODEL_OPTION|DEFAULT_[A-Z]+_MODEL)(_(DESCRIPTION|NAME|SUPPORTED_CAPABILITIES))?)$/
// Network and TLS settings reach the same endpoint with the same account.
const KEPT_CLAUDE =
  /^CLAUDE_CODE_(DISABLE_[A-Z0-9_]+|MAX_[A-Z0-9_]+|USE_POWERSHELL_TOOL|GIT_BASH_PATH|CERT_STORE|CLIENT_CERT|CLIENT_KEY|CLIENT_KEY_PASSPHRASE|HTTPS?_PROXY)$/

/** The environment a quota-bound Claude child inherits. Any Claude or Anthropic variable can move
 *  billing, credential storage or model traffic elsewhere, and new ones keep appearing, so only
 *  model choices and harmless limits survive; dropping one only returns the child to the bound
 *  subscription. The caller sets the bound CLAUDE_CONFIG_DIR afterwards. */
export function aeroSubscriptionClaudeEnv(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform
): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => {
      const key = platform === 'win32' ? name.toUpperCase() : name
      if (key.startsWith('ANTHROPIC_')) {
        return KEPT_ANTHROPIC.test(key)
      }
      if (key.startsWith('CLAUDE')) {
        return KEPT_CLAUDE.test(key)
      }
      return !CLAUDE_AUTH_ENV_VARS.some((auth) => auth === key)
    })
  )
}
