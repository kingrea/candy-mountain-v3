/**
 * The plain shapes the read (and later write) operations answer, and the readers that turn Jira's REST v3 records into
 * them. They hide Jira's field quirks: per-site custom field ids, status category keys, a sprint list per issue, ADF bodies.
 */
import { adfToMarkdown } from './adf-to-markdown'
import { arrayOf, idOf, isoOf, numberOf, objectOf, stringOf } from './jira-json'
import { jiraUserOf, type JiraUser } from './rest-client'
import type { JiraSiteFields } from './site-fields'

/** Every status category, in display order. Jira's `new` is `to_do`, `indeterminate` is `in_progress`; a status with no category reads as `to_do`. */
export const JIRA_STATUS_CATEGORIES = ['to_do', 'in_progress', 'done'] as const
export type JiraStatusCategory = (typeof JIRA_STATUS_CATEGORIES)[number]

/** Every sprint state, as Jira names them. */
export const JIRA_SPRINT_STATES = ['active', 'future', 'closed'] as const
export type JiraSprintState = (typeof JIRA_SPRINT_STATES)[number]

/** A workflow status. `name` is the site's own (open) name; `category` is one of three. */
export interface JiraStatus {
  id: string
  name: string
  category: JiraStatusCategory
}

/** An issue type (Story, Bug, Epic, Sub-task, or the site's own). */
export interface JiraIssueType {
  id: string
  name: string
  iconUrl: string | null
  /** True for a sub-task type. */
  subtask: boolean
  /** Jira's hierarchy: 0 a standard issue, -1 a sub-task, 1 an epic (JIRA_EPIC_HIERARCHY_LEVEL), higher on Premium plans. */
  hierarchyLevel: number
}

/** The issue type hierarchy level of an epic. A parent at this level is the issue's epic. */
export const JIRA_EPIC_HIERARCHY_LEVEL = 1

/** A priority (the site's own names). */
export interface JiraPriority {
  id: string
  name: string
  iconUrl: string | null
}

/** The issue's parent: its epic, or the issue a sub-task belongs to. */
export interface JiraIssueParent {
  key: string
  summary: string
  type: JiraIssueType
}

/** A sprint. Dates are ISO 8601 UTC, null when the sprint has none yet (a future sprint) or Jira did not say. */
export interface JiraSprint {
  id: number
  name: string
  state: JiraSprintState
  startDate: string | null
  endDate: string | null
  /** When a closed sprint was completed. */
  completeDate: string | null
}

/** One issue as a list shows it. Every time is ISO 8601 in UTC, whatever offset Jira gave. */
export interface JiraIssue {
  /** Jira's key, such as `ABC-12`. */
  key: string
  summary: string
  status: JiraStatus
  type: JiraIssueType
  priority: JiraPriority | null
  assignee: JiraUser | null
  reporter: JiraUser | null
  labels: string[]
  parent: JiraIssueParent | null
  /** The active sprint the issue is in, else the next future one, else null (never a closed sprint). */
  sprint: JiraSprint | null
  /** Null when the site has no story-point field or the issue has no estimate. */
  storyPoints: number | null
  /** ISO 8601 UTC. */
  created: string
  /** ISO 8601 UTC. */
  updated: string
  /** The issue's page in Jira's web UI. */
  url: string
}

/** One issue with its description. */
export interface JiraIssueDetail extends JiraIssue {
  /** Markdown, converted from Jira's document format; null when the issue has none (or only an empty document). */
  description: string | null
}

/** One comment. */
export interface JiraComment {
  id: string
  /** Null when Jira hides who wrote it (an anonymous or removed account). */
  author: JiraUser | null
  /** Markdown, converted from Jira's document format. */
  body: string
  /** ISO 8601 UTC. */
  created: string
  /** ISO 8601 UTC; later than `created` when the comment was edited. */
  updated: string
  /** The comment in Jira's web UI. */
  url: string
}

/** A status the issue can move to now (a JiraStatus), with the workflow transition that leads there. */
export interface JiraReachableStatus extends JiraStatus {
  /** The transition's id, which a move sends to Jira. */
  transitionId: string
  /** The transition's own name, such as "Start progress"; often the same as the status's. */
  transitionName: string
}

/** The issue fields every read asks Jira for, besides the site's sprint and story-point fields. */
export const JIRA_ISSUE_FIELDS = ['summary', 'status', 'issuetype', 'priority', 'assignee', 'reporter', 'labels', 'parent', 'created', 'updated'] as const

/** The fields to ask for on this site; with `description` for a detail read. */
export function jiraIssueFieldsFor(siteFields: JiraSiteFields, withDescription = false): string[] {
  return [...JIRA_ISSUE_FIELDS, ...(withDescription ? ['description'] : []), ...siteFields.sprint, ...siteFields.storyPoints]
}

/** The issue's page on the site. */
export function jiraIssueUrl(site: string, key: string): string {
  return `${site}/browse/${encodeURIComponent(key)}`
}

export function jiraStatusCategoryOf(statusCategory: unknown): JiraStatusCategory {
  const key = stringOf(objectOf(statusCategory)?.key)
  if (key === 'done') return 'done'
  if (key === 'indeterminate') return 'in_progress'
  return 'to_do'
}

/** A Jira status record (an issue's `status`, a transition's `to`); undefined without an id or name. */
export function jiraStatusOf(raw: unknown): JiraStatus | undefined {
  const record = objectOf(raw)
  const id = idOf(record?.id)
  const name = stringOf(record?.name)
  if (!record || !id || !name) return undefined
  return { id, name, category: jiraStatusCategoryOf(record.statusCategory) }
}

/** Stands in for an issue type Jira did not send. */
const UNKNOWN_ISSUE_TYPE: JiraIssueType = { id: '', name: 'Issue', iconUrl: null, subtask: false, hierarchyLevel: 0 }

function issueTypeOf(raw: unknown): JiraIssueType {
  const record = objectOf(raw)
  const name = stringOf(record?.name)
  if (!record || !name) return { ...UNKNOWN_ISSUE_TYPE }
  const subtask = record.subtask === true
  const level = record.hierarchyLevel
  return {
    id: idOf(record.id) ?? name,
    name,
    iconUrl: stringOf(record.iconUrl) ?? null,
    subtask,
    hierarchyLevel: typeof level === 'number' && Number.isInteger(level) ? level : subtask ? -1 : 0,
  }
}

function priorityOf(raw: unknown): JiraPriority | null {
  const record = objectOf(raw)
  const name = stringOf(record?.name)
  if (!record || !name) return null
  return { id: idOf(record.id) ?? name, name, iconUrl: stringOf(record.iconUrl) ?? null }
}

function parentOf(raw: unknown): JiraIssueParent | null {
  const record = objectOf(raw)
  const key = stringOf(record?.key)
  if (!record || !key) return null
  const fields = objectOf(record.fields)
  return { key, summary: stringOf(fields?.summary) ?? '', type: issueTypeOf(fields?.issuetype) }
}

function sprintOf(raw: unknown): JiraSprint | undefined {
  const record = objectOf(raw)
  const id = Number(idOf(record?.id))
  const state = stringOf(record?.state)?.toLowerCase()
  if (!record || !Number.isSafeInteger(id) || !(JIRA_SPRINT_STATES as readonly string[]).includes(state ?? '')) return undefined
  return {
    id,
    name: stringOf(record.name) ?? `Sprint ${id}`,
    state: state as JiraSprintState,
    startDate: isoOf(record.startDate),
    endDate: isoOf(record.endDate),
    completeDate: isoOf(record.completeDate),
  }
}

/** The active sprint among an issue's sprints, else the future one starting first, else null. */
export function currentJiraSprint(sprints: readonly JiraSprint[]): JiraSprint | null {
  const active = sprints.find(sprint => sprint.state === 'active')
  if (active) return active
  const future = sprints.filter(sprint => sprint.state === 'future')
  // A future sprint with no start date yet comes after any that has one; ties go to the lower (older) sprint id.
  const order = (sprint: JiraSprint) => (sprint.startDate ? Date.parse(sprint.startDate) : Number.POSITIVE_INFINITY)
  future.sort((a, b) => order(a) - order(b) || a.id - b.id)
  return future[0] ?? null
}

/**
 * A Jira issue record (from search or GET issue) in the plain shape; undefined without a key. `siteFields` names where the
 * site keeps sprints and story points. The description is read only by `jiraIssueDetailOf`.
 */
export function jiraIssueOf(raw: unknown, site: string, siteFields: JiraSiteFields): JiraIssue | undefined {
  const record = objectOf(raw)
  const key = stringOf(record?.key)
  if (!record || !key) return undefined
  const fields = objectOf(record.fields) ?? {}

  const sprints = siteFields.sprint.flatMap(id => arrayOf(fields[id]).map(sprintOf).filter((sprint): sprint is JiraSprint => sprint !== undefined))
  const storyPoints = siteFields.storyPoints.map(id => numberOf(fields[id])).find(points => points !== null) ?? null

  return {
    key,
    summary: stringOf(fields.summary) ?? '',
    status: jiraStatusOf(fields.status) ?? { id: '', name: 'Unknown', category: 'to_do' },
    type: issueTypeOf(fields.issuetype),
    priority: priorityOf(fields.priority),
    assignee: jiraUserOf(fields.assignee) ?? null,
    reporter: jiraUserOf(fields.reporter) ?? null,
    labels: arrayOf(fields.labels).filter((label): label is string => typeof label === 'string' && label !== ''),
    parent: parentOf(fields.parent),
    sprint: currentJiraSprint(sprints),
    storyPoints,
    created: isoOf(fields.created) ?? '',
    updated: isoOf(fields.updated) ?? '',
    url: jiraIssueUrl(site, key),
  }
}

/** As `jiraIssueOf`, with the description as markdown. */
export function jiraIssueDetailOf(raw: unknown, site: string, siteFields: JiraSiteFields): JiraIssueDetail | undefined {
  const issue = jiraIssueOf(raw, site, siteFields)
  if (!issue) return undefined
  const description = objectOf(objectOf(raw)?.fields)?.description
  const markdown = description == null ? '' : adfToMarkdown(description)
  return { ...issue, description: markdown.trim() ? markdown : null }
}

/** A Jira comment record in the plain shape; undefined without an id. */
export function jiraCommentOf(raw: unknown, site: string, issueKey: string): JiraComment | undefined {
  const record = objectOf(raw)
  const id = idOf(record?.id)
  if (!record || !id) return undefined
  const created = isoOf(record.created) ?? ''
  return {
    id,
    author: jiraUserOf(record.author) ?? null,
    body: record.body == null ? '' : adfToMarkdown(record.body),
    created,
    updated: isoOf(record.updated) ?? created,
    url: `${jiraIssueUrl(site, issueKey)}?focusedCommentId=${encodeURIComponent(id)}`,
  }
}

/** A Jira transition record as the status it reaches; undefined when it names no status or Jira says it is unavailable. */
export function jiraReachableStatusOf(raw: unknown): JiraReachableStatus | undefined {
  const record = objectOf(raw)
  const transitionId = idOf(record?.id)
  const status = jiraStatusOf(record?.to)
  if (!record || !transitionId || !status || record.isAvailable === false) return undefined
  return { ...status, transitionId, transitionName: stringOf(record.name) ?? status.name }
}
