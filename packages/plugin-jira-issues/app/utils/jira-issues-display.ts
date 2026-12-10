import type { BadgeProps } from '@nuxt/ui'
import type { JiraIssueType, JiraPriority, JiraStatusCategory } from '../../src/wire'

export interface JiraIssuesIconMeta {
  label: string
  icon: string
  /** A text colour class for the icon. */
  class: string
}

export interface JiraIssuesStatusMeta {
  /** The badge colour. */
  color: NonNullable<BadgeProps['color']>
  /** The icon standing in for the badge on a narrow row, with its text colour class. */
  icon: string
  class: string
}

const STATUS_META: Record<JiraStatusCategory, JiraIssuesStatusMeta> = {
  to_do: { color: 'neutral', icon: 'i-lucide-circle', class: 'text-muted' },
  in_progress: { color: 'info', icon: 'i-lucide-circle-dot', class: 'text-info' },
  done: { color: 'success', icon: 'i-lucide-circle-check', class: 'text-success' },
}

/** A status is coloured by its category, as Jira does: the site's status names are its own. */
export function jiraIssuesStatusMeta(category: JiraStatusCategory): JiraIssuesStatusMeta {
  return STATUS_META[category]
}

// Jira's issue type and priority icons are served by the site and often need its sign-in, so the list draws its own
// from the common names and falls back to a neutral one for a site's own.
const TYPE_ICONS: Record<string, { icon: string, class: string }> = {
  'bug': { icon: 'i-lucide-bug', class: 'text-red-500' },
  'story': { icon: 'i-lucide-bookmark', class: 'text-green-500' },
  'task': { icon: 'i-lucide-square-check', class: 'text-blue-500' },
  'epic': { icon: 'i-lucide-zap', class: 'text-purple-500' },
  'sub-task': { icon: 'i-lucide-corner-down-right', class: 'text-sky-500' },
  'subtask': { icon: 'i-lucide-corner-down-right', class: 'text-sky-500' },
}

export function jiraIssuesTypeMeta(type: Pick<JiraIssueType, 'name' | 'subtask'>): JiraIssuesIconMeta {
  const known = TYPE_ICONS[type.name.toLowerCase()] ?? (type.subtask ? TYPE_ICONS.subtask : undefined)
  return { label: type.name, icon: known?.icon ?? 'i-lucide-circle-dashed', class: known?.class ?? 'text-muted' }
}

const PRIORITY_ICONS: Record<string, { icon: string, class: string }> = {
  highest: { icon: 'i-lucide-chevrons-up', class: 'text-red-500' },
  blocker: { icon: 'i-lucide-chevrons-up', class: 'text-red-500' },
  critical: { icon: 'i-lucide-chevrons-up', class: 'text-red-500' },
  high: { icon: 'i-lucide-chevron-up', class: 'text-orange-500' },
  major: { icon: 'i-lucide-chevron-up', class: 'text-orange-500' },
  medium: { icon: 'i-lucide-equal', class: 'text-amber-500' },
  low: { icon: 'i-lucide-chevron-down', class: 'text-blue-500' },
  minor: { icon: 'i-lucide-chevron-down', class: 'text-blue-500' },
  lowest: { icon: 'i-lucide-chevrons-down', class: 'text-blue-400' },
  trivial: { icon: 'i-lucide-chevrons-down', class: 'text-blue-400' },
}

export function jiraIssuesPriorityMeta(priority: Pick<JiraPriority, 'name'> | null): JiraIssuesIconMeta {
  if (!priority) return { label: 'No priority', icon: 'i-lucide-minus', class: 'text-dimmed' }
  const known = PRIORITY_ICONS[priority.name.toLowerCase()]
  return { label: priority.name, icon: known?.icon ?? 'i-lucide-equal', class: known?.class ?? 'text-muted' }
}

/**
 * When the list was read from Jira: `short` for the toolbar (the time, with the date when it was not today) and `full`
 * for its title.
 */
export function jiraIssuesReadAtLabel(readAt: string, now: Date = new Date()): { short: string, full: string } {
  const read = new Date(readAt)
  const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(read)
  const today = read.toDateString() === now.toDateString()
  const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(read)
  return {
    short: today ? `at ${time}` : `on ${day} at ${time}`,
    full: new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'long' }).format(read),
  }
}
