/**
 * The per-project cache of the issue list. Jira is slow and rate limited and the product keeps no copy, so a list read
 * from Jira is answered again for a short while, and readers that arrive while it is being read wait for that one read.
 * Nothing is written to disk; a restart starts empty.
 */

/** How long a list read from Jira is answered again, counted from when the read began (`readAt`). */
export const JIRA_ISSUE_LIST_CACHE_MS = 30_000

/**
 * Which list a project's entry holds. `variant` names everything else the list depends on (the connection, its site and
 * its project keys), so a project that changes connection or keys misses the entry instead of answering the old list.
 */
export interface JiraIssueListCacheKey {
  workspaceId: string
  variant: string
}

export interface JiraIssueListCacheOptions {
  /** How long a settled read is answered again; JIRA_ISSUE_LIST_CACHE_MS by default. 0 caches nothing but still shares a read in flight. */
  ttlMs?: number
  /** Milliseconds since the epoch; `Date.now` by default. Tests pass a clock they move. */
  now?: () => number
}

export interface JiraIssueListCache<T> {
  /**
   * The project's cached list when there is one for `key.variant` that is still being read or was read less than the
   * lifetime ago; otherwise starts `load(readAt)` (readAt being now, in ms) and caches it. `fresh` always starts a new
   * read, which later readers then share. A read that fails is not cached; every reader waiting on it gets its error.
   */
  read(key: JiraIssueListCacheKey, load: (readAt: number) => Promise<T>, options?: { fresh?: boolean }): Promise<T>
  /** Forgets the project's list, so the next read goes to Jira. A read in flight still answers the readers already waiting on it, and is not cached. */
  invalidate(workspaceId: string): void
}

interface Entry<T> {
  variant: string
  readAt: number
  promise: Promise<T>
  settled: boolean
}

export function createJiraIssueListCache<T>({ ttlMs = JIRA_ISSUE_LIST_CACHE_MS, now = Date.now }: JiraIssueListCacheOptions = {}): JiraIssueListCache<T> {
  // One entry per project: the list it shows now. A project's older variants are replaced, so the map never outgrows the projects.
  const entries = new Map<string, Entry<T>>()

  return {
    read({ workspaceId, variant }, load, { fresh = false } = {}) {
      const at = now()
      const cached = entries.get(workspaceId)
      if (!fresh && cached && cached.variant === variant && (!cached.settled || at - cached.readAt < ttlMs)) return cached.promise

      const promise = load(at)
      const entry: Entry<T> = { variant, readAt: at, promise, settled: false }
      entries.set(workspaceId, entry)
      promise.then(
        () => {
          entry.settled = true
        },
        () => {
          if (entries.get(workspaceId) === entry) entries.delete(workspaceId)
        },
      )
      return promise
    },
    invalidate(workspaceId) {
      entries.delete(workspaceId)
    },
  }
}
