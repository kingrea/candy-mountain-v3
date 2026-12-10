/**
 * The Jira actions an agent can take on a person's behalf, each defined once: its model-facing name, description and input
 * schema, the manifest tool it needs, whether it writes to Jira, and `execute`. Nothing here knows which kind of agent is
 * calling. A surface that offers the actions (the built-in assistant in `src/assistant-tools.ts`, a hosted MCP server for
 * agent sessions) checks the caller's grant for `action.tool`, builds a JiraActionContext and relays what `execute`
 * answers: `createJiraActionRunner` in `src/action-runner.ts` does the first two for any surface.
 *
 * Every action goes through the plugin's service, so it sees what the page sees and no more: the project's own Jira
 * projects, the same cache invalidation after a write, the same failures. `execute` never throws: what cannot be done
 * comes back as a refusal whose `reason` is a complete sentence for the model to pass on.
 */
import { JiraIssuesFailure, type JiraIssuesFailureCode } from './errors'
import {
  JIRA_ISSUE_SEARCH_DEFAULT_LIMIT,
  JIRA_ISSUE_SEARCH_JQL_MAX_LENGTH,
  JIRA_ISSUE_SEARCH_MAX_LIMIT,
  JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH,
  jiraCommentBodyOf,
  jiraIssueSearchJql,
  jiraIssueSearchLimitOf,
  type JiraIssueSearchFilters,
  type JiraIssuesProject,
  type JiraIssuesService,
} from './service'
import {
  JIRA_ACCOUNT_ID_PATTERN,
  JIRA_COMMENT_MAX_LENGTH,
  JIRA_ISSUES_COMMENT_TOOL,
  JIRA_ISSUES_READ_TOOL,
  JIRA_ISSUES_WRITE_TOOL,
  JIRA_STATUS_CATEGORIES,
  type JiraComment,
  type JiraIssue,
  type JiraIssueDetail,
  type JiraStatus,
  type JiraStatusCategory,
  type JiraUser,
} from './wire'

// ---------------------------------------------------------------------------------------------------------------------
// The form

export const JIRA_ACTION_NAMES = ['jira_search_issues', 'jira_get_issue', 'jira_transition_issue', 'jira_assign_issue', 'jira_add_comment'] as const
export type JiraActionName = (typeof JIRA_ACTION_NAMES)[number]

/** The manifest tool an action needs: reading, changing status and assignee, or commenting. */
export type JiraActionToolId = typeof JIRA_ISSUES_READ_TOOL | typeof JIRA_ISSUES_WRITE_TOOL | typeof JIRA_ISSUES_COMMENT_TOOL

/**
 * Whether a person is asking right now, as the surface knows it. A writing action runs only when `person` is true: the
 * turn being answered was sent by the authenticated person the call is for (`context.project.person`), in the
 * conversation the agent is in. A prompt the product sent, a session nobody is prompting, or a conversation held for
 * people outside the product is `person: false`, with the surface's own `reason` when it has a better one than
 * JIRA_ACTION_NO_HUMAN_TURN. `signal` aborts when that turn ends, and stops a write with it.
 */
export type JiraActionTurn =
  | { person: true, signal?: AbortSignal }
  | { person: false, reason?: string }

/** Everything an action is told about the call. The surface builds one per call; nothing is read from anywhere else. */
export interface JiraActionContext {
  /** The plugin's service: the only way an action reaches Jira. */
  service: JiraIssuesService
  /** The project (the platform's workspace) and the person the agent acts for. */
  project: JiraIssuesProject
  /** The address of an issue's page in Candy Mountain (`jiraIssueViewRoute`, with the web app's origin in front when the surface knows it). The address in Jira comes from Jira with the issue. */
  pageUrl(issueKey: string): string
  /** Asked by the writing actions, once, before anything else. The reading actions never ask. */
  turn(): JiraActionTurn
  /** Stops the action's Jira calls when it aborts. */
  signal?: AbortSignal
}

/** An object JSON Schema, as both the platform's assistant and its agent MCP host take one. */
export interface JiraActionInputSchema {
  type: 'object'
  properties: Record<string, Record<string, unknown>>
  required: string[]
  additionalProperties: false
}

/**
 * Why an action did not do what was asked. The service's own codes (JiraIssuesFailureCode) pass through; the rest:
 * - `no_human_turn`: a writing action with no current turn from an authenticated person; nothing was written.
 * - `person_not_found`, `ambiguous_person`: no one, or more than one, matches a name; carries `candidates`.
 * - `cancelled`: the call was stopped before it finished.
 * - `failed`: something unexpected went wrong; the reason carries the error's message.
 * - `plugin_unknown`, `not_enabled`, `not_granted`: the platform gate's refusals, answered by a surface that checks the
 *   grant before `execute` (the action runner); `not_ready` comes from either.
 */
export type JiraActionRefusalCode =
  | JiraIssuesFailureCode
  | 'no_human_turn'
  | 'person_not_found'
  | 'ambiguous_person'
  | 'cancelled'
  | 'failed'
  | 'plugin_unknown'
  | 'not_enabled'
  | 'not_granted'

/** A person as an action names them: enough to tell two people apart and to ask for one of them again. */
export interface JiraActionPerson {
  name: string
  /** Null when the person's Jira profile hides it. */
  email: string | null
  accountId: string
}

/** A status as an action names it. */
export interface JiraActionStatus {
  name: string
  category: JiraStatusCategory
}

export interface JiraActionRefusal {
  refused: true
  code: JiraActionRefusalCode
  /** One or more whole sentences saying what was not done and why, naming any candidates or reachable statuses in words: a surface that can only answer text answers this alone. */
  reason: string
  /** On `person_not_found` and `ambiguous_person`: the people it could be, at most JIRA_ACTION_CANDIDATE_LIMIT. */
  candidates?: JiraActionPerson[]
  /** On `status_unreachable`: the statuses the issue can move to now. */
  reachableStatuses?: JiraActionStatus[]
  /** On `jira_rate_limited` and `jira_unavailable`, when Jira said how long to wait. */
  retryAfterSeconds?: number
}

export interface JiraActionResult<Data = unknown> {
  refused: false
  /** One or two sentences naming what was found or done; for one issue, its key, summary and both links. */
  summary: string
  /** JSON-serialisable and compact; see the action's data type. */
  data: Data
}

export type JiraActionOutcome<Data = unknown> = JiraActionResult<Data> | JiraActionRefusal

/** The two links every result carries for an issue. */
export interface JiraActionLinks {
  /** The issue on the Jira site. */
  jiraUrl: string
  /** The issue's page in Candy Mountain. */
  candyMountainUrl: string
}

export interface JiraActionIssueRef extends JiraActionLinks {
  key: string
  summary: string
}

/** An issue as a search lists it: no description. Names are Jira's own; times are ISO 8601 UTC. */
export interface JiraActionIssueLine extends JiraActionIssueRef {
  status: string
  statusCategory: JiraStatusCategory
  type: string
  priority: string | null
  /** The assignee's display name; null when unassigned. */
  assignee: string | null
  /** The sprint it is in now (active, else the next future one); null for the backlog. */
  sprint: string | null
  updated: string
}

export interface JiraActionIssueDetail extends JiraActionIssueLine {
  reporter: string | null
  labels: string[]
  /** Its epic, or for a sub-task the issue it belongs to. */
  parent: { key: string, summary: string } | null
  storyPoints: number | null
  created: string
  /** Markdown, at most JIRA_ACTION_DESCRIPTION_MAX_LENGTH characters; null when the issue has none. */
  description: string | null
  /** True when the description was longer and its end was left out. */
  descriptionTruncated: boolean
}

export interface JiraActionComment {
  author: string | null
  created: string
  /** Markdown, at most JIRA_ACTION_COMMENT_BODY_MAX_LENGTH characters. */
  body: string
  bodyTruncated: boolean
}

export interface JiraSearchIssuesData {
  issues: JiraActionIssueLine[]
  /** True when more issues matched than `limit`; the rest were left out. */
  truncated: boolean
  limit: number
  /** The JQL that was run, the project's own Jira projects included. */
  jql: string
}

export interface JiraGetIssueData {
  issue: JiraActionIssueDetail
  /** The statuses the issue can move to now; jira_transition_issue takes one of these names. */
  reachableStatuses: JiraActionStatus[]
  /** The latest comments, oldest first, at most JIRA_ACTION_COMMENT_LIMIT. */
  comments: JiraActionComment[]
  /** True when the issue has older comments than these. */
  olderCommentsOmitted: boolean
}

export interface JiraTransitionIssueData {
  issue: JiraActionIssueLine
  /** False when the issue was already in the status and nothing was changed. */
  moved: boolean
  /** The status it was in before. */
  from: string
  reachableStatuses: JiraActionStatus[]
}

export interface JiraAssignIssueData {
  issue: JiraActionIssueLine
  /** Who it is assigned to now; null when unassigned. */
  assignee: JiraActionPerson | null
}

export interface JiraAddCommentData {
  issue: JiraActionIssueRef
  comment: {
    id: string
    /** Whose name Jira shows on the comment: the owner of the connection's API token. */
    author: string | null
    created: string
    /** The comment on the Jira site. */
    jiraUrl: string
  }
}

export interface JiraActionData {
  jira_search_issues: JiraSearchIssuesData
  jira_get_issue: JiraGetIssueData
  jira_transition_issue: JiraTransitionIssueData
  jira_assign_issue: JiraAssignIssueData
  jira_add_comment: JiraAddCommentData
}

/** One action: data for whoever lists tools to a model, and the function that carries it out. */
export interface JiraAction<Name extends JiraActionName = JiraActionName> {
  /** The model-facing name: unique among the tools a model is shown, and stable. */
  name: Name
  /** A few words for a person reading a transcript or a tool list. */
  title: string
  /** What the model is told the action does, when to use it and what it answers. */
  description: string
  inputSchema: JiraActionInputSchema
  /** The manifest tool the person the agent acts for must hold; the surface checks it, `execute` does not. */
  tool: JiraActionToolId
  /** True when it changes Jira: it then needs `context.turn()` to answer a person. */
  writes: boolean
  /**
   * Carries the action out for `context.project`. `input` is the model's arguments as parsed JSON; it is validated here,
   * whatever the surface checked. Never throws: answers a result, or a refusal with its reason.
   */
  execute(input: Record<string, unknown>, context: JiraActionContext): Promise<JiraActionOutcome<JiraActionData[Name]>>
}

// ---------------------------------------------------------------------------------------------------------------------
// Wording and limits

/**
 * The last line of every comment an agent adds, as markdown: Jira shows the comment under the name of the connection's
 * token owner, so the comment itself says an agent wrote it. Rendered in italics, as a paragraph of its own.
 */
export const JIRA_AGENT_COMMENT_ATTRIBUTION = '_Written by an agent through Candy Mountain._'
/** What is added to an agent's comment: a blank line, then the attribution. */
export const JIRA_AGENT_COMMENT_SUFFIX = `\n\n${JIRA_AGENT_COMMENT_ATTRIBUTION}`
/** The longest comment an agent can give: the attribution counts toward Jira's limit (JIRA_COMMENT_MAX_LENGTH). */
export const JIRA_AGENT_COMMENT_MAX_LENGTH = JIRA_COMMENT_MAX_LENGTH - JIRA_AGENT_COMMENT_SUFFIX.length

/** The reason a writing action gives when no person is asking, unless the surface has its own. */
export const JIRA_ACTION_NO_HUMAN_TURN
  = 'There is no current turn from an authenticated person, so nothing was changed in Jira. Changing Jira needs a message the signed-in person sent in this conversation; a prompt sent by the product does not count. Tell the person what you would change and let them ask for it.'

/**
 * The reason a surface gives (as its JiraActionTurn's `reason`) when the conversation is held for people outside the
 * product, such as a Slack thread: whoever is asking there is not a signed-in person, so the agent reads Jira and changes nothing.
 */
export const JIRA_ACTION_OUTSIDE_CONVERSATION
  = 'This conversation is held for people outside Candy Mountain, such as a Slack thread, so Jira can be read here but not changed, and nothing was changed. A signed-in person can make the change on the issue\'s page in Candy Mountain or in Jira.'

/** At most this many people are named in a refusal. */
export const JIRA_ACTION_CANDIDATE_LIMIT = 20
/** jira_get_issue answers at most this many comments, the latest ones. */
export const JIRA_ACTION_COMMENT_LIMIT = 20
/** Longest description jira_get_issue answers, in characters. */
export const JIRA_ACTION_DESCRIPTION_MAX_LENGTH = 6000
/** Longest comment body jira_get_issue answers, in characters. */
export const JIRA_ACTION_COMMENT_BODY_MAX_LENGTH = 1500

// ---------------------------------------------------------------------------------------------------------------------
// Building blocks

const refuse = (code: JiraActionRefusalCode, reason: string, extra: Omit<JiraActionRefusal, 'refused' | 'code' | 'reason'> = {}): JiraActionRefusal =>
  ({ refused: true, code, reason, ...extra })

const invalid = (message: string) => new JiraIssuesFailure('invalid_request', message)

const statusOf = ({ name, category }: JiraStatus): JiraActionStatus => ({ name, category })
const personOf = (user: JiraUser): JiraActionPerson => ({ name: user.displayName, email: user.emailAddress, accountId: user.accountId })

/** The refusal for a failure of the service, word for word: its message already names the issue, the reason and Jira's own words. */
function refusalOfFailure(failure: JiraIssuesFailure): JiraActionRefusal {
  // The connection package's messages already quote Jira, without its closing full stop.
  const words = failure.jiraMessage?.trim().replace(/\.$/, '')
  const said = words && !failure.message.includes(words) ? ` Jira said: ${words}.` : ''
  const wait = failure.retryAfterSeconds === undefined ? '' : ` Jira asked to wait ${failure.retryAfterSeconds} seconds before trying again.`
  return refuse(failure.code, `${failure.message}${said}${wait}`, {
    ...(failure.reachableStatuses === undefined ? {} : { reachableStatuses: failure.reachableStatuses.map(statusOf) }),
    ...(failure.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: failure.retryAfterSeconds }),
  })
}

interface ActionSpec<Name extends JiraActionName> extends Omit<JiraAction<Name>, 'execute'> {
  run(args: Record<string, unknown>, context: JiraActionContext): Promise<JiraActionOutcome<JiraActionData[Name]>>
}

/**
 * Wraps an action's own work in what every action does: a writing action first asks for a person's turn, arguments the
 * schema does not list are refused, and whatever the work throws becomes a refusal.
 */
function defineJiraAction<Name extends JiraActionName>(spec: ActionSpec<Name>): JiraAction<Name> {
  const { run, ...action } = spec
  const listed = Object.keys(action.inputSchema.properties)
  return {
    ...action,
    async execute(input, context) {
      let signal = context.signal
      try {
        if (action.writes) {
          const turn = context.turn()
          if (!turn.person) return refuse('no_human_turn', turn.reason?.trim() || JIRA_ACTION_NO_HUMAN_TURN)
          if (turn.signal) signal = signal ? AbortSignal.any([signal, turn.signal]) : turn.signal
        }
        signal?.throwIfAborted()
        const args = typeof input === 'object' && input !== null && !Array.isArray(input) ? input : {}
        const unlisted = Object.keys(args).filter(name => !listed.includes(name))
        if (unlisted.length) throw invalid(`${action.name} takes only ${listed.join(', ')}; it does not take ${unlisted.slice(0, 5).join(', ')}.`)
        return await run(args, { ...context, signal })
      }
      catch (error) {
        if (error instanceof JiraIssuesFailure) return refusalOfFailure(error)
        if (signal?.aborted) {
          return refuse('cancelled', action.writes
            ? 'The action was stopped before it finished. If the change had already reached Jira it was made; read the issue again to see.'
            : 'The action was stopped before it finished.')
        }
        return refuse('failed', `${action.name} failed unexpectedly: ${error instanceof Error ? error.message : String(error)}`)
      }
    },
  }
}

/** A text argument: trimmed, undefined when absent, null or blank and not required. */
function textArg(args: Record<string, unknown>, name: string, options: { required: true, max?: number }): string
function textArg(args: Record<string, unknown>, name: string, options?: { required?: false, max?: number }): string | undefined
function textArg(args: Record<string, unknown>, name: string, { required = false, max }: { required?: boolean, max?: number } = {}): string | undefined {
  const value = args[name]
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    if (required) throw invalid(`Give ${name}.`)
    return undefined
  }
  if (typeof value !== 'string') throw invalid(`${name} must be text.`)
  if (max !== undefined && value.trim().length > max) throw invalid(`${name} must be at most ${max} characters.`)
  return value.trim()
}

const cut = (text: string, max: number) => text.length > max ? { text: `${text.slice(0, max).trimEnd()}…`, truncated: true } : { text, truncated: false }

function refOf(issue: Pick<JiraIssue, 'key' | 'summary' | 'url'>, context: JiraActionContext): JiraActionIssueRef {
  return { key: issue.key, summary: issue.summary, jiraUrl: issue.url, candyMountainUrl: context.pageUrl(issue.key) }
}

function lineOf(issue: JiraIssue, context: JiraActionContext): JiraActionIssueLine {
  return {
    ...refOf(issue, context),
    status: issue.status.name,
    statusCategory: issue.status.category,
    type: issue.type.name,
    priority: issue.priority?.name ?? null,
    assignee: issue.assignee?.displayName ?? null,
    sprint: issue.sprint?.name ?? null,
    updated: issue.updated,
  }
}

function detailOf(issue: JiraIssueDetail, context: JiraActionContext): JiraActionIssueDetail {
  const description = issue.description === null ? null : cut(issue.description, JIRA_ACTION_DESCRIPTION_MAX_LENGTH)
  return {
    ...lineOf(issue, context),
    reporter: issue.reporter?.displayName ?? null,
    labels: issue.labels,
    parent: issue.parent && { key: issue.parent.key, summary: issue.parent.summary },
    storyPoints: issue.storyPoints,
    created: issue.created,
    description: description?.text ?? null,
    descriptionTruncated: description?.truncated ?? false,
  }
}

function commentOf(comment: JiraComment): JiraActionComment {
  const body = cut(comment.body, JIRA_ACTION_COMMENT_BODY_MAX_LENGTH)
  return { author: comment.author?.displayName ?? null, created: comment.created, body: body.text, bodyTruncated: body.truncated }
}

/** `ABC-12 "Summary"`: how a result names an issue. */
const named = (issue: Pick<JiraIssue, 'key' | 'summary'>) => `${issue.key} "${issue.summary}"`
/** Both links, for the end of a summary about one issue. */
const linksOf = (ref: JiraActionLinks) => `In Jira: ${ref.jiraUrl} In Candy Mountain: ${ref.candyMountainUrl}`

/** The project's Jira project keys in words, such as `the Jira project ABC`; never calls Jira. */
function scopeOf({ service, project }: Pick<JiraActionContext, 'service' | 'project'>): string {
  const { projectKeys } = service.jiraFor(project)
  return `the Jira ${projectKeys.length === 1 ? 'project' : 'projects'} ${projectKeys.join(', ')}`
}

// People by name

const ME = /^(?:me|myself)$/i
const UNASSIGNED = /^(?:unassigned|nobody|no one|no-one|none)$/i
/** An Atlassian account id as Jira writes them now (`712020:` and a UUID) or wrote them before (24 letters and digits): taken as the person, not as a name. */
const ACCOUNT_ID = /^(?:(?=[a-z]*[0-9])[0-9a-z]{24}|[0-9]{3,}:[0-9a-f-]{36})$/

const folded = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()

/** The people of a refusal in words; an email or account id is added only where names alone would not tell two apart. */
function peopleInWords(people: readonly JiraUser[]): string {
  const shown = people.slice(0, JIRA_ACTION_CANDIDATE_LIMIT)
  const times = (name: string) => shown.filter(other => folded(other.displayName) === folded(name)).length
  const names = shown.map(person => times(person.displayName) > 1 ? `${person.displayName} (${person.emailAddress ?? `account id ${person.accountId}`})` : person.displayName)
  return `${names.join(', ')}${people.length > shown.length ? ` and ${people.length - shown.length} more` : ''}`
}

/** Who a name means, among the people who can be assigned issues in the project's Jira projects; a refusal when it is no one or more than one. */
async function personNamed(name: string, context: JiraActionContext): Promise<{ accountId: string, name: string } | JiraActionRefusal> {
  const { service, project, signal } = context
  if (ME.test(name)) {
    const me = await service.me(project, { signal })
    return { accountId: me.accountId, name: me.displayName }
  }
  if (ACCOUNT_ID.test(name) && JIRA_ACCOUNT_ID_PATTERN.test(name)) return { accountId: name, name }

  const wanted = folded(name)
  const is = (person: JiraUser) => folded(person.displayName) === wanted || (person.emailAddress !== null && folded(person.emailAddress) === wanted)
  let matches = await service.people(project, name, { signal })
  let everyone: JiraUser[] | undefined
  if (matches.length === 0) {
    // Jira matches the start of a name's words; look through everyone for a name given another way before giving up.
    everyone = await service.people(project, '', { signal })
    matches = everyone.filter(person => folded(person.displayName).includes(wanted) || (person.emailAddress !== null && folded(person.emailAddress).includes(wanted)))
  }
  const exact = matches.filter(is)
  const found = exact.length === 1 ? exact[0] : exact.length === 0 && matches.length === 1 ? matches[0] : undefined
  if (found) return { accountId: found.accountId, name: found.displayName }

  const shown = name.slice(0, 80)
  if (matches.length === 0) {
    const candidates = everyone ?? []
    const who = candidates.length ? ` The people who can be are: ${peopleInWords(candidates)}.` : ''
    return refuse('person_not_found', `No one who can be assigned issues in ${scopeOf(context)} is named '${shown}'.${who} Ask the person who they mean; nothing was changed.`, {
      candidates: candidates.slice(0, JIRA_ACTION_CANDIDATE_LIMIT).map(personOf),
    })
  }
  const candidates = exact.length > 1 ? exact : matches
  const how = exact.length > 1 ? 'give their email or account id instead of the name' : 'give the full name'
  return refuse('ambiguous_person', `More than one person who can be assigned issues in ${scopeOf(context)} matches '${shown}': ${peopleInWords(candidates)}. Ask the person which one they mean, then ${how}; nothing was changed.`, {
    candidates: candidates.slice(0, JIRA_ACTION_CANDIDATE_LIMIT).map(personOf),
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// The actions

const ISSUE_ARGUMENT = {
  type: 'string',
  minLength: 1,
  maxLength: 500,
  description: 'The issue: its key, such as ABC-12, or a link to it on this project\'s Jira site (a pasted browse link works as it is).',
}

const ASSIGNEE_FORMS = 'a person\'s name as Jira shows it (or the start of it, or their email), \'me\' for the owner of the Jira connection\'s account, or \'unassigned\''

export const JIRA_SEARCH_ISSUES = defineJiraAction({
  name: 'jira_search_issues',
  title: 'Search Jira issues',
  description: [
    'Find issues in this project\'s Jira projects. Every filter given must match; with none, the most recently updated issues are listed.',
    'The search never leaves the project\'s own Jira projects, whatever the JQL says.',
    `Answers up to \`limit\` issues (${JIRA_ISSUE_SEARCH_DEFAULT_LIMIT} unless asked, at most ${JIRA_ISSUE_SEARCH_MAX_LIMIT}), each with its key, summary, status, assignee, sprint and two links: jiraUrl (the issue in Jira) and candyMountainUrl (its page in Candy Mountain).`,
    '`truncated: true` means more issues matched than were answered: say so and narrow the search. Descriptions and comments are not included; use jira_get_issue for one issue.',
  ].join(' '),
  inputSchema: {
    type: 'object',
    properties: {
      text: { type: 'string', maxLength: JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH, description: 'Words to look for in the issues\' summary, description and comments.' },
      assignee: { type: 'string', maxLength: JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH, description: `Only issues assigned to this person: ${ASSIGNEE_FORMS} for issues nobody is assigned to.` },
      statusCategory: { type: 'string', enum: [...JIRA_STATUS_CATEGORIES], description: 'Only issues whose status is in this category: to_do (not started), in_progress, or done.' },
      activeSprint: { type: 'boolean', description: 'true for only the issues in a sprint that is running now.' },
      jql: {
        type: 'string',
        maxLength: JIRA_ISSUE_SEARCH_JQL_MAX_LENGTH,
        description: 'A JQL condition for anything the other filters cannot say, such as `labels = urgent AND created >= -7d`; it may end with its own ORDER BY. It is combined with the other filters and with the project\'s Jira projects, so it can only narrow the search.',
      },
      limit: { type: 'integer', minimum: 1, maximum: JIRA_ISSUE_SEARCH_MAX_LIMIT, description: `The most issues to answer; ${JIRA_ISSUE_SEARCH_DEFAULT_LIMIT} when left out.` },
    },
    required: [],
    additionalProperties: false,
  },
  tool: JIRA_ISSUES_READ_TOOL,
  writes: false,
  async run(args, context) {
    const { service, project, signal } = context
    const filters: JiraIssueSearchFilters = {}
    const text = textArg(args, 'text', { max: JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH })
    if (text !== undefined) filters.text = text
    const jql = textArg(args, 'jql', { max: JIRA_ISSUE_SEARCH_JQL_MAX_LENGTH })
    if (jql !== undefined) filters.jql = jql
    if (args.statusCategory !== undefined && args.statusCategory !== null) filters.statusCategory = args.statusCategory as JiraStatusCategory
    if (args.activeSprint !== undefined && args.activeSprint !== null) filters.activeSprint = args.activeSprint as boolean
    if (args.limit !== undefined && args.limit !== null) filters.limit = args.limit as number
    // Refuse what is malformed before a person is looked up in Jira; the search itself checks the same again.
    jiraIssueSearchLimitOf(filters.limit)
    jiraIssueSearchJql(service.jiraFor(project).projectKeys, filters)

    let assignedTo = ''
    const assignee = textArg(args, 'assignee', { max: JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH })
    if (assignee !== undefined && UNASSIGNED.test(assignee)) {
      filters.assignee = null
      assignedTo = ' that nobody is assigned to'
    }
    else if (assignee !== undefined) {
      const person = await personNamed(assignee, context)
      if ('refused' in person) return person
      filters.assignee = person.accountId
      assignedTo = ` assigned to ${person.name}`
    }

    const found = await service.search(project, filters, { signal })
    const issues = found.issues.map(issue => lineOf(issue, context))
    const where = `in ${scopeOf(context)}${assignedTo}`
    const count = `${issues.length} Jira ${issues.length === 1 ? 'issue' : 'issues'}`
    const more = found.limit < JIRA_ISSUE_SEARCH_MAX_LIMIT ? `narrow the search, or ask for up to ${JIRA_ISSUE_SEARCH_MAX_LIMIT} with limit` : 'narrow the search'
    const summary = found.truncated
      ? `Showing the first ${count} ${where}; more match and were left out, so say the list is cut short and ${more}.`
      : issues.length ? `Found ${count} ${where}.` : `No Jira issue ${where} matches.`
    return { refused: false, summary, data: { issues, truncated: found.truncated, limit: found.limit, jql: found.jql } }
  },
})

export const JIRA_GET_ISSUE = defineJiraAction({
  name: 'jira_get_issue',
  title: 'Read a Jira issue',
  description: [
    'Read one issue of this project\'s Jira projects from its key or from a pasted Jira link: its fields, its description, its latest comments and the statuses it can move to now.',
    'A link to another Jira site, or an issue of a Jira project this project does not look at, is answered as not found.',
    'The answer carries two links to hand to people: jiraUrl (the issue in Jira) and candyMountainUrl (its page in Candy Mountain).',
  ].join(' '),
  inputSchema: { type: 'object', properties: { issue: ISSUE_ARGUMENT }, required: ['issue'], additionalProperties: false },
  tool: JIRA_ISSUES_READ_TOOL,
  writes: false,
  async run(args, context) {
    const { service, project, signal } = context
    const key = service.issueKeyOf(project, textArg(args, 'issue', { required: true }))
    const read = await service.issue(project, key, { signal })
    const issue = detailOf(read.issue, context)
    const comments = read.comments.slice(-JIRA_ACTION_COMMENT_LIMIT)
    const who = issue.assignee ? `assigned to ${issue.assignee}` : 'unassigned'
    return {
      refused: false,
      summary: `${named(issue)} is ${issue.status}, ${who}. ${linksOf(issue)}`,
      data: {
        issue,
        reachableStatuses: read.reachableStatuses.map(statusOf),
        comments: comments.map(commentOf),
        olderCommentsOmitted: read.commentsTruncated || comments.length < read.comments.length,
      },
    }
  },
})

export const JIRA_TRANSITION_ISSUE = defineJiraAction({
  name: 'jira_transition_issue',
  title: 'Move a Jira issue to a status',
  description: [
    'Move an issue to another status, named as Jira names it (such as In Progress or Done).',
    'An issue can only move where its workflow allows from the status it is in: when the status asked for is not one of those, nothing is changed and the refusal lists the statuses it can move to now (jira_get_issue lists them too).',
    'Jira records the change under the name of the Jira connection\'s account. Use it only when the person asked for the move.',
  ].join(' '),
  inputSchema: {
    type: 'object',
    properties: {
      issue: ISSUE_ARGUMENT,
      status: { type: 'string', minLength: 1, maxLength: JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH, description: 'The name of the status to move the issue to, as Jira names it; capitals do not matter.' },
    },
    required: ['issue', 'status'],
    additionalProperties: false,
  },
  tool: JIRA_ISSUES_WRITE_TOOL,
  writes: true,
  async run(args, context) {
    const { service, project, signal } = context
    const key = service.issueKeyOf(project, textArg(args, 'issue', { required: true }))
    const status = textArg(args, 'status', { required: true, max: JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH })
    const change = await service.moveToStatus(project, key, status, { signal })
    const issue = lineOf(change.issue, context)
    const moved = change.from.id !== change.issue.status.id
    return {
      refused: false,
      summary: moved
        ? `Moved ${named(issue)} from ${change.from.name} to ${issue.status}. ${linksOf(issue)}`
        : `${named(issue)} is already in ${issue.status}; nothing was changed. ${linksOf(issue)}`,
      data: { issue, moved, from: change.from.name, reachableStatuses: change.reachableStatuses.map(statusOf) },
    }
  },
})

export const JIRA_ASSIGN_ISSUE = defineJiraAction({
  name: 'jira_assign_issue',
  title: 'Assign a Jira issue',
  description: [
    'Assign an issue to a person, to \'me\' (the owner of the Jira connection\'s account, who is also whose name Jira shows on the change), or to nobody with \'unassigned\'.',
    'A name that matches no one, or more than one person, changes nothing: the refusal lists who it could be, so ask the person which one they mean.',
    'Use it only when the person asked for the change.',
  ].join(' '),
  inputSchema: {
    type: 'object',
    properties: {
      issue: ISSUE_ARGUMENT,
      assignee: { type: 'string', minLength: 1, maxLength: JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH, description: `Who to assign the issue to: ${ASSIGNEE_FORMS} to assign it to nobody.` },
    },
    required: ['issue', 'assignee'],
    additionalProperties: false,
  },
  tool: JIRA_ISSUES_WRITE_TOOL,
  writes: true,
  async run(args, context) {
    const { service, project, signal } = context
    const key = service.issueKeyOf(project, textArg(args, 'issue', { required: true }))
    const assignee = textArg(args, 'assignee', { required: true, max: JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH })
    let accountId: string | null = null
    if (!UNASSIGNED.test(assignee)) {
      const person = await personNamed(assignee, context)
      if ('refused' in person) return person
      accountId = person.accountId
    }
    const change = await service.assign(project, key, accountId, { signal })
    const issue = lineOf(change.issue, context)
    const now = change.issue.assignee
    return {
      refused: false,
      summary: `${now ? `Assigned ${named(issue)} to ${now.displayName}` : `${named(issue)} is now unassigned`}. ${linksOf(issue)}`,
      data: { issue, assignee: now && personOf(now) },
    }
  },
})

export const JIRA_ADD_COMMENT = defineJiraAction({
  name: 'jira_add_comment',
  title: 'Comment on a Jira issue',
  description: [
    'Add a comment to an issue, written in markdown.',
    'Jira shows the comment under the name of the Jira connection\'s account, so a closing line saying it was written by an agent through Candy Mountain is added for you: do not add one yourself, and do not sign the comment as the person.',
    'Calling it twice adds two comments. Use it only when the person asked for the comment.',
  ].join(' '),
  inputSchema: {
    type: 'object',
    properties: {
      issue: ISSUE_ARGUMENT,
      body: { type: 'string', minLength: 1, maxLength: JIRA_AGENT_COMMENT_MAX_LENGTH, description: `The comment, in markdown; at most ${JIRA_AGENT_COMMENT_MAX_LENGTH} characters.` },
    },
    required: ['issue', 'body'],
    additionalProperties: false,
  },
  tool: JIRA_ISSUES_COMMENT_TOOL,
  writes: true,
  async run(args, context) {
    const { service, project, signal } = context
    const key = service.issueKeyOf(project, textArg(args, 'issue', { required: true }))
    const given = typeof args.body === 'string' ? args.body.trimEnd() : ''
    // The agent's own words must be a comment by themselves: the attribution never makes an empty comment sendable.
    if (given.length > JIRA_AGENT_COMMENT_MAX_LENGTH) {
      throw invalid(`The comment is ${given.length} characters long; an agent's comment can be at most ${JIRA_AGENT_COMMENT_MAX_LENGTH}, which is Jira's limit less the line saying an agent wrote it.`)
    }
    const body = jiraCommentBodyOf(given)
    const attributed = body.endsWith(JIRA_AGENT_COMMENT_ATTRIBUTION) ? body : `${body}${JIRA_AGENT_COMMENT_SUFFIX}`
    const { issue: commented, comment } = await service.commentOn(project, key, attributed, { signal })
    const issue = refOf(commented, context)
    const author = comment.author?.displayName ?? null
    return {
      refused: false,
      summary: `Commented on ${named(issue)}. Jira shows the comment under ${author ?? 'the Jira connection\'s account'}, and it ends with a line saying an agent wrote it. The comment: ${comment.url} ${linksOf(issue)}`,
      data: { issue, comment: { id: comment.id, author, created: comment.created, jiraUrl: comment.url } },
    }
  },
})

/** Every action, reads first. A surface offers all of them and lets the grants decide. */
export const JIRA_ACTIONS: readonly JiraAction[] = [JIRA_SEARCH_ISSUES, JIRA_GET_ISSUE, JIRA_TRANSITION_ISSUE, JIRA_ASSIGN_ISSUE, JIRA_ADD_COMMENT]

/**
 * An action's description for one project: the description, then which Jira projects the project looks at, so the model
 * knows what "this project's Jira projects" are. Just the description while the project has no usable Jira connection.
 */
export function jiraActionDescription(action: Pick<JiraAction, 'description'>, context: Pick<JiraActionContext, 'service' | 'project'>): string {
  try {
    const jira = context.service.jiraFor(context.project)
    return `${action.description} This project looks at ${scopeOf(context)} on ${new URL(jira.client.site).host}.`
  }
  catch {
    return action.description
  }
}

/**
 * An outcome as one text, for a surface that answers a model text alone (an MCP tool result): a refusal's reason, or a
 * result's summary followed by its data as JSON.
 */
export function jiraActionText(outcome: JiraActionOutcome): string {
  return outcome.refused ? outcome.reason : `${outcome.summary}\n\n${JSON.stringify(outcome.data)}`
}
