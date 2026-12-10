import type { WritableComputedRef } from 'vue'

/** How long a remembered choice lasts in the browser: a year, as the shell's own remembered choices do. */
export const JIRA_ISSUES_REMEMBER_SECONDS = 60 * 60 * 24 * 365

/** The cookie a remembered choice lives in: its useState key with dots for the colons a cookie name may not hold. */
export function jiraIssuesRememberedCookieName(key: string): string {
  return key.replaceAll(':', '.')
}

/**
 * The browser's cookie behind a remembered choice, as Nuxt reads and writes it (JSON, a year, the whole site). Only
 * useJiraIssuesRemembered writes it; tests use it to carry the cookie from one load of the page to the next.
 */
export function useJiraIssuesRememberedCookie(key: string) {
  return useCookie<unknown>(jiraIssuesRememberedCookieName(key), {
    maxAge: JIRA_ISSUES_REMEMBER_SECONDS,
    sameSite: 'lax',
    path: '/',
  })
}

export interface JiraIssuesRememberedOptions<T> {
  /** The value a stored one holds. It may be anything (an older shape, a hand-edited cookie), so check it. */
  read: (stored: unknown) => T
  /** Values not worth keeping, such as the defaults: setting one deletes the cookie. null and undefined always do. */
  isDefault?: (value: T) => boolean
}

/**
 * A choice the page remembers per browser across navigation and reloads: shared by every component through useState
 * under `key`, and kept in a cookie (jiraIssuesRememberedCookieName(key)) that the next load reads, the way the shell
 * remembers the last project and the chat rail's place. A cookie rather than local storage so the server render reads
 * the same choice the browser will, and the page does not flash its defaults first.
 */
export function useJiraIssuesRemembered<T>(key: string, options: JiraIssuesRememberedOptions<T>): WritableComputedRef<T> {
  const cookie = useJiraIssuesRememberedCookie(key)
  const state = useState<T>(key, () => options.read(cookie.value))
  return computed<T>({
    get: () => state.value,
    set: (value) => {
      state.value = value
      cookie.value = value === null || value === undefined || options.isDefault?.(value) ? null : value
    },
  })
}
