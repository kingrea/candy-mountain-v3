/**
 * The routes of the wire contract (README, Routes): a thin HTTP layer over the service. Each is a workspace route behind
 * the platform's gate, which answers `not_ready`, `not_granted`, `not_enabled` or `plugin_unknown` before the handler runs
 * and so before Jira is called: the reads need the jira-issues view, moving and assigning the jira-issues.write tool and
 * commenting the jira-issues.comment tool.
 */
import { getWorkspaceBySlug, requirePlugin, WorkspaceError, type AppEnv } from '@crab-shack/platform-daemon'
import { Hono, type Context } from 'hono'
import { JiraIssuesFailure } from './errors'
import { jiraIssuesPlugin } from './manifest'
import type { JiraIssuesProject, JiraIssuesService } from './service'
import {
  JIRA_ISSUES_COMMENT_TOOL,
  JIRA_ISSUES_VIEW,
  JIRA_ISSUES_WRITE_TOOL,
  type AddJiraCommentRequest,
  type AssignJiraIssueRequest,
  type JiraCommentResponse,
  type JiraIssueChangeResponse,
  type JiraIssueListResponse,
  type JiraIssueResponse,
  type MoveJiraIssueRequest,
} from './wire'

/** Answers a JiraIssuesFailure (or the platform's WorkspaceError) with its body and status; anything else is the platform's 500. */
export function onJiraIssuesError(error: Error, c: Context<AppEnv>) {
  if (error instanceof JiraIssuesFailure) return c.json(error.body, error.status)
  if (error instanceof WorkspaceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
  throw error
}

/** The project and person a request is for: the workspace of `:slug` and the signed-in actor. */
export function jiraIssuesProjectOf(c: Context<AppEnv>): JiraIssuesProject {
  const workspace = getWorkspaceBySlug(c.var.db, c.req.param('slug') ?? '', c.var.workspaceLabel)
  return { workspaceId: workspace.id, person: c.var.actor }
}

/** `fresh` of the list's query: absent or `false` may use the cache, `true` reads Jira again, anything else is refused. */
function freshOf(c: Context<AppEnv>): boolean {
  const values = c.req.queries('fresh') ?? []
  if (values.length === 0) return false
  if (values.length === 1 && values[0] === 'true') return true
  if (values.length === 1 && values[0] === 'false') return false
  throw new JiraIssuesFailure('invalid_request', 'The query \'fresh\' takes true or false, once.')
}

/** The request's JSON object body, or `invalid_request` for no body, malformed JSON or anything but an object. */
async function bodyOf(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  const raw = await c.req.text()
  let body: unknown
  try {
    body = JSON.parse(raw)
  }
  catch {
    throw new JiraIssuesFailure('invalid_request', 'The request body must be a JSON object.')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new JiraIssuesFailure('invalid_request', 'The request body must be a JSON object.')
  return body as Record<string, unknown>
}

// The parsers check the body's shape; the service checks the values themselves, for the agent tools as much as the routes.

async function moveRequestOf(c: Context<AppEnv>): Promise<MoveJiraIssueRequest> {
  const { statusId } = await bodyOf(c)
  if (typeof statusId !== 'string') throw new JiraIssuesFailure('invalid_request', 'The request body must hold statusId, the id of a Jira status as a string.')
  return { statusId }
}

async function assignRequestOf(c: Context<AppEnv>): Promise<AssignJiraIssueRequest> {
  const body = await bodyOf(c)
  // Required, so a body without it never unassigns by accident.
  if (!('accountId' in body) || (typeof body.accountId !== 'string' && body.accountId !== null)) {
    throw new JiraIssuesFailure('invalid_request', 'The request body must hold accountId, a Jira account id as a string, or null to unassign the issue.')
  }
  return { accountId: body.accountId }
}

async function commentRequestOf(c: Context<AppEnv>): Promise<AddJiraCommentRequest> {
  const { body } = await bodyOf(c)
  if (typeof body !== 'string') throw new JiraIssuesFailure('invalid_request', 'The request body must hold body, the comment as markdown.')
  return { body }
}

/** Mounted at WORKSPACES_PATH. */
export function jiraIssuesRoutes(service: JiraIssuesService) {
  const app = new Hono<AppEnv>()
  app.onError(onJiraIssuesError)
  const read = requirePlugin({ plugin: jiraIssuesPlugin.id, view: JIRA_ISSUES_VIEW })
  const write = requirePlugin({ plugin: jiraIssuesPlugin.id, tool: JIRA_ISSUES_WRITE_TOOL })
  const comment = requirePlugin({ plugin: jiraIssuesPlugin.id, tool: JIRA_ISSUES_COMMENT_TOOL })

  app.get('/:slug/jira-issues', read, async (c) => {
    const list: JiraIssueListResponse = await service.list(jiraIssuesProjectOf(c), { fresh: freshOf(c), signal: c.req.raw.signal })
    return c.json(list)
  })

  app.get('/:slug/jira-issues/:key', read, async (c) => {
    const detail: JiraIssueResponse = await service.issue(jiraIssuesProjectOf(c), c.req.param('key'), { signal: c.req.raw.signal })
    return c.json(detail)
  })

  app.post('/:slug/jira-issues/:key/status', write, async (c) => {
    const { statusId } = await moveRequestOf(c)
    const change: JiraIssueChangeResponse = await service.move(jiraIssuesProjectOf(c), c.req.param('key'), statusId, { signal: c.req.raw.signal })
    return c.json(change)
  })

  app.put('/:slug/jira-issues/:key/assignee', write, async (c) => {
    const { accountId } = await assignRequestOf(c)
    const change: JiraIssueChangeResponse = await service.assign(jiraIssuesProjectOf(c), c.req.param('key'), accountId, { signal: c.req.raw.signal })
    return c.json(change)
  })

  app.post('/:slug/jira-issues/:key/comments', comment, async (c) => {
    const { body } = await commentRequestOf(c)
    const added: JiraCommentResponse = await service.comment(jiraIssuesProjectOf(c), c.req.param('key'), body, { signal: c.req.raw.signal })
    return c.json(added, 201)
  })

  return app
}
