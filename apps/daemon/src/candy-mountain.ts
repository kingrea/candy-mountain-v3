import { CANDY_MOUNTAIN_PRODUCT, MODULES } from '@candy-mountain/candy-mountain'
import { resolveNotificationSettings, type Product } from '@crab-shack/platform-daemon'
import { capabilityDefinitions, type CapabilityDefinitionOptions } from './definitions'
import { candyMountainSettings } from './settings'

/** `env` overrides the product's settings; only the entry point passes the process environment. */
export function candyMountainProduct(options: CapabilityDefinitionOptions = {}, env: NodeJS.ProcessEnv = {}): Product {
  // The Jira and GitHub tools answer agents a link to each issue's page, which is only a link with the web app's origin in front:
  // the one the platform reads from CRAB_WEB_URL for its own links, default included. An option given here wins.
  const { webUrl } = resolveNotificationSettings(env)
  const capabilities = capabilityDefinitions({
    ...options,
    'jira-issues': { webUrl, ...options['jira-issues'] },
    'github-issues': { webUrl, ...options['github-issues'] },
  })
  // Every connection type comes with the capability that owns it.
  return { config: CANDY_MOUNTAIN_PRODUCT, capabilities, modules: MODULES, connectionTypes: [], settings: candyMountainSettings(env) }
}

export const CANDY_MOUNTAIN: Product = candyMountainProduct()
