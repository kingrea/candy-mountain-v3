/**
 * The plugin's one failure type, shared by its routes and (later) its agent tools: a wire error code, its HTTP status and
 * the extra fields the contract (`src/wire.ts`) gives that code, built from the connection package's JiraApiError or
 * raised by the service itself (a malformed key, an issue outside the project's Jira projects).
 */
import { JiraApiError, type JiraErrorCode } from '@candy-mountain/connection-jira'
import { JIRA_ISSUES_ERROR_STATUS, type JiraIssuesError, type JiraIssuesErrorCode, type JiraStatus } from './wire'

/**
 * The platform gate's code for a plugin that is not ready. The service answers it too when the gate let a request
 * through and the connection package still has no Jira client for the project (its `forProject` answered not ok), so the
 * page and the agent tools see one code for "Jira is not connected" whichever check caught it.
 */
export const JIRA_ISSUES_NOT_READY = 'not_ready'
export const JIRA_ISSUES_NOT_READY_STATUS = 409

export type JiraIssuesFailureCode = JiraIssuesErrorCode | typeof JIRA_ISSUES_NOT_READY
export type JiraIssuesFailureStatus = (typeof JIRA_ISSUES_ERROR_STATUS)[JiraIssuesErrorCode] | typeof JIRA_ISSUES_NOT_READY_STATUS

export interface JiraIssuesFailureDetails {
  jiraMessage?: string
  retryAfterSeconds?: number
  reachableStatuses?: JiraStatus[]
}

/** The body a failed route answers: `JiraIssuesErrorBody`, or the gate's own `not_ready` shape. */
export interface JiraIssuesFailureBody {
  error: Omit<JiraIssuesError, 'code'> & { code: JiraIssuesFailureCode }
}

/** A failure the service raises: `message` is a sentence for a person and never holds a credential. */
export class JiraIssuesFailure extends Error {
  readonly code: JiraIssuesFailureCode
  readonly status: JiraIssuesFailureStatus
  readonly jiraMessage: string | undefined
  readonly retryAfterSeconds: number | undefined
  readonly reachableStatuses: JiraStatus[] | undefined

  constructor(code: JiraIssuesFailureCode, message: string, details: JiraIssuesFailureDetails = {}) {
    super(message)
    this.name = 'JiraIssuesFailure'
    this.code = code
    this.status = code === JIRA_ISSUES_NOT_READY ? JIRA_ISSUES_NOT_READY_STATUS : JIRA_ISSUES_ERROR_STATUS[code]
    this.jiraMessage = details.jiraMessage
    this.retryAfterSeconds = details.retryAfterSeconds
    this.reachableStatuses = details.reachableStatuses
  }

  /** The route's answer body, with only the extra fields that are set. */
  get body(): JiraIssuesFailureBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.jiraMessage === undefined ? {} : { jiraMessage: this.jiraMessage }),
        ...(this.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: this.retryAfterSeconds }),
        ...(this.reachableStatuses === undefined ? {} : { reachableStatuses: this.reachableStatuses }),
      },
    }
  }
}

/** The contract's mapping from the connection package's JiraApiError codes (README, Routes). */
const FROM_JIRA = {
  bad_request: 'jira_refused',
  forbidden: 'jira_refused',
  jira_error: 'jira_refused',
  not_found: 'not_found',
  unauthorized: 'jira_unauthorized',
  invalid_site: 'jira_unauthorized',
  missing_credentials: 'jira_unauthorized',
  rate_limited: 'jira_rate_limited',
  unavailable: 'jira_unavailable',
  invalid_response: 'jira_unavailable',
  unreachable: 'jira_unreachable',
} as const satisfies Record<JiraErrorCode, JiraIssuesErrorCode>

/**
 * The failure for an error the service caught: a JiraIssuesFailure as it is, a JiraApiError mapped to its wire code with
 * Jira's reason (the client has already redacted the token from both), and undefined for anything else, which the caller
 * rethrows (an aborted signal, a bug).
 */
export function jiraIssuesFailureOf(error: unknown): JiraIssuesFailure | undefined {
  if (error instanceof JiraIssuesFailure) return error
  if (!(error instanceof JiraApiError)) return undefined
  const code = FROM_JIRA[error.code]
  // `jira_refused` always carries Jira's words; when the client refused before sending there are none but its own.
  const jiraMessage = code === 'jira_refused' ? (error.jiraMessage ?? error.message) : code === 'not_found' ? undefined : error.jiraMessage
  const retryAfterSeconds = code === 'jira_rate_limited' || code === 'jira_unavailable' ? error.retryAfterSeconds : undefined
  return new JiraIssuesFailure(code, error.message, { jiraMessage, retryAfterSeconds })
}

/** Runs `work`, turning what it throws into a JiraIssuesFailure where one applies. */
export async function asJiraIssuesFailure<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw jiraIssuesFailureOf(error) ?? error
  }
}
