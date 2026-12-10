/**
 * The signed-in Jira Cloud REST client: the only code that makes HTTP requests to Jira.
 * It signs every request in with a classic API token (HTTP basic: the account's email and the token) against the site's
 * own address, answers parsed JSON, and turns every failure into one JiraApiError with the token redacted. Nothing retries.
 */

/** Every code a JiraApiError carries. */
export const JIRA_ERROR_CODES = [
  'invalid_site',
  'missing_credentials',
  'bad_request',
  'unauthorized',
  'forbidden',
  'not_found',
  'rate_limited',
  'jira_error',
  'unavailable',
  'unreachable',
  'invalid_response',
] as const

/**
 * - `invalid_site`: the site URL is not an https address of a Jira Cloud site (thrown when the client is created).
 * - `missing_credentials`: no email or no API token (thrown when the client is created).
 * - `bad_request`: Jira answered 400, such as a malformed query, and Jira's message says what; or the client refused to send
 *   a request it could not make (an empty project key, a path that leaves the site), with no status.
 * - `unauthorized`: 401, the email or token is wrong, expired or revoked.
 * - `forbidden`: 403, the token's owner may not do this, or Jira wants a CAPTCHA solved first.
 * - `not_found`: 404, the thing does not exist or the token's owner cannot see it (Jira does not say which).
 * - `rate_limited`: 429; `retryAfterSeconds` is how long Jira said to wait, when it said.
 * - `jira_error`: any other 4xx.
 * - `unavailable`: 5xx; `retryAfterSeconds` is set when Jira sent Retry-After.
 * - `unreachable`: no HTTP answer at all (DNS, connection, TLS), or the connection dropped mid-answer.
 * - `invalid_response`: an answer that is not JSON, or JSON without what was asked for: often not a Jira site.
 */
export type JiraErrorCode = (typeof JIRA_ERROR_CODES)[number]

export interface JiraApiErrorDetails {
  status?: number
  jiraMessage?: string
  retryAfterSeconds?: number
}

/** The one error the client throws. Its message, `jiraMessage` and everything else on it never hold the token or the authorization header. */
export class JiraApiError extends Error {
  readonly code: JiraErrorCode
  /** The HTTP status Jira answered with; undefined when there was no answer. */
  readonly status: number | undefined
  /** Jira's own words from the error body, when it gave any. */
  readonly jiraMessage: string | undefined
  /** How long Jira said to wait before asking again (Retry-After or X-RateLimit-Reset), in whole seconds. */
  readonly retryAfterSeconds: number | undefined

  constructor(code: JiraErrorCode, message: string, details: JiraApiErrorDetails = {}) {
    super(message)
    this.name = 'JiraApiError'
    this.code = code
    this.status = details.status
    this.jiraMessage = details.jiraMessage
    this.retryAfterSeconds = details.retryAfterSeconds
  }
}

/** What makes an HTTP request. `globalThis.fetch` by default; a test passes a fake Jira. */
export type JiraFetch = (url: string, init: RequestInit) => Promise<Response>

export interface JiraCredentials {
  /** The Jira Cloud site's address, such as `https://acme.atlassian.net`. A bare host gets https; any path is dropped. */
  site: string
  /** The email of the Atlassian account that owns the token. */
  email: string
  /** A classic Atlassian API token of that account. */
  token: string
}

export interface JiraRestClientOptions {
  fetch?: JiraFetch
}

export type JiraQueryValue = string | number | boolean | readonly (string | number)[] | undefined

export interface JiraRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  /** Added to the URL; an array repeats the parameter, undefined leaves it out. */
  query?: Record<string, JiraQueryValue>
  /** Sent as JSON. */
  body?: unknown
  signal?: AbortSignal
  /** Names what was asked for in error messages, such as `project ABC`. */
  subject?: string
}

export interface JiraCallOptions {
  signal?: AbortSignal
}

/** A Jira person. `emailAddress` is null when the person's profile visibility hides it. */
export interface JiraUser {
  accountId: string
  displayName: string
  emailAddress: string | null
  /** The 48x48 avatar, when Jira gives one. */
  avatarUrl: string | null
}

export interface JiraProject {
  id: string
  key: string
  name: string
  avatarUrl: string | null
  /** The project's page on the site. */
  url: string
}

export interface JiraRestClient {
  /** The normalised site origin every request goes to, such as `https://acme.atlassian.net`. */
  readonly site: string
  /** Who the token signs in as. */
  myself(options?: JiraCallOptions): Promise<JiraUser>
  /** One project by key (or id); `not_found` when it does not exist or the token's owner cannot browse it. */
  project(key: string, options?: JiraCallOptions): Promise<JiraProject>
  /** A signed-in request to a REST path such as `/rest/api/3/search/jql`, answering the parsed JSON (undefined for an empty answer). */
  request<T = unknown>(path: string, options?: JiraRequestOptions): Promise<T>
}

/** The site's origin: https only, path, query and credentials dropped. Throws JiraApiError `invalid_site`. */
export function normaliseJiraSite(site: string): string {
  const trimmed = site.trim()
  const invalid = (why: string) => new JiraApiError('invalid_site', `The Jira site '${trimmed}' ${why}. Use the site's own address, such as https://acme.atlassian.net.`)
  if (!trimmed) throw new JiraApiError('invalid_site', 'No Jira site is set. Use the site\'s own address, such as https://acme.atlassian.net.')
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
  } catch {
    throw invalid('is not an address')
  }
  if (url.protocol !== 'https:') throw invalid('is not an https address')
  if (url.username || url.password) throw invalid('holds a user name or password')
  if (url.hostname === 'api.atlassian.com') throw invalid('is Atlassian\'s API gateway, which this connection does not use')
  return url.origin
}

const HINTS: Partial<Record<JiraErrorCode, string>> = {
  unauthorized: 'check the email and API token; the token may have expired or been revoked',
  forbidden: 'the token\'s owner may not do this',
  not_found: 'check that it exists and that the token\'s owner can see it',
  invalid_response: 'check that the site is a Jira Cloud site',
}

const CAPTCHA_HINT = 'Jira wants a CAPTCHA solved: sign in to the site in a browser as the token\'s owner, then try again'

/** Creates a client for one site and token. Throws JiraApiError `invalid_site` or `missing_credentials` at once; every request rejects only with JiraApiError, or with the signal's reason once it aborts. */
export function createJiraRestClient(credentials: JiraCredentials, options: JiraRestClientOptions = {}): JiraRestClient {
  const site = normaliseJiraSite(credentials.site)
  const email = credentials.email.trim()
  const token = credentials.token.trim()
  if (!email) throw new JiraApiError('missing_credentials', 'No email is set for the Jira API token.')
  if (!token) throw new JiraApiError('missing_credentials', 'No Jira API token is set.')

  const basic = Buffer.from(`${email}:${token}`, 'utf8').toString('base64')
  const secrets = [...new Set([token, encodeURIComponent(token), basic])]
  const redact = (text: string) => secrets.reduce((out, secret) => out.split(secret).join('[redacted]'), text)
  const fail = (code: JiraErrorCode, message: string, details: JiraApiErrorDetails = {}) =>
    new JiraApiError(code, redact(message), { ...details, jiraMessage: details.jiraMessage === undefined ? undefined : redact(details.jiraMessage) })
  const doFetch: JiraFetch = options.fetch ?? ((url, init) => globalThis.fetch(url, init))

  async function request<T = unknown>(path: string, { method = 'GET', query, body, signal, subject = path }: JiraRequestOptions = {}): Promise<T> {
    signal?.throwIfAborted()
    const url = new URL(path, site)
    if (url.origin !== site) throw fail('bad_request', `The Jira path '${path}' leaves the site ${site}.`)
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value === undefined) continue
      for (const one of Array.isArray(value) ? value : [value]) url.searchParams.append(name, String(one))
    }
    const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Basic ${basic}` }
    if (body !== undefined) headers['Content-Type'] = 'application/json'

    let response: Response
    try {
      response = await doFetch(url.toString(), { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal })
    } catch (cause) {
      signal?.throwIfAborted()
      throw fail('unreachable', `Could not reach Jira at ${site} for ${subject}: ${describeCause(cause)}.`)
    }

    let text: string
    try {
      text = await response.text()
    } catch (cause) {
      signal?.throwIfAborted()
      throw fail('unreachable', `The connection to Jira at ${site} dropped while answering ${subject}: ${describeCause(cause)}.`, { status: response.status })
    }

    if (!response.ok) {
      const status = response.status
      const code = codeFor(status)
      const jiraMessage = jiraMessageOf(text, response.headers.get('content-type'))
      const retryAfterSeconds = retryAfterOf(response.headers)
      const captcha = /AUTHENTICATION_DENIED/i.test(response.headers.get('x-seraph-loginreason') ?? '')
      const hint = captcha ? CAPTCHA_HINT
        : code === 'rate_limited' ? (retryAfterSeconds === undefined ? 'Jira asked to wait before trying again' : `Jira asked to wait ${retryAfterSeconds} s`)
          : HINTS[code]
      const said = jiraMessage ?? response.statusText.trim()
      throw fail(code, `Jira returned ${status} for ${subject}${said ? `: ${said.replace(/\.$/, '')}` : ''}${hint ? ` (${hint})` : ''}.`, { status, jiraMessage, retryAfterSeconds })
    }

    if (!text.trim()) return undefined as T
    try {
      return JSON.parse(text) as T
    } catch {
      throw fail('invalid_response', `Jira at ${site} sent an answer that is not JSON for ${subject} (${HINTS.invalid_response}).`, { status: response.status })
    }
  }

  return Object.freeze({
    site,
    request,
    async myself({ signal }: JiraCallOptions = {}) {
      const subject = 'the signed-in person'
      const raw = await request<unknown>('/rest/api/3/myself', { signal, subject })
      const user = jiraUserOf(raw)
      if (!user) throw fail('invalid_response', `Jira at ${site} sent no person for ${subject} (${HINTS.invalid_response}).`)
      return user
    },
    async project(key: string, { signal }: JiraCallOptions = {}) {
      const wanted = key.trim()
      if (!wanted) throw fail('bad_request', 'No Jira project key was given.')
      const subject = `project ${wanted}`
      const raw = await request<unknown>(`/rest/api/3/project/${encodeURIComponent(wanted)}`, { signal, subject })
      const record = objectOf(raw)
      const id = stringOf(record?.id)
      const projectKey = stringOf(record?.key)
      const name = stringOf(record?.name)
      if (!record || !id || !projectKey || !name) throw fail('invalid_response', `Jira at ${site} sent no project for ${subject} (${HINTS.invalid_response}).`)
      return { id, key: projectKey, name, avatarUrl: avatarOf(record.avatarUrls), url: `${site}/browse/${encodeURIComponent(projectKey)}` }
    },
  })
}

/** A Jira user record (from /myself, an issue's assignee, a user search) in the client's shape, or undefined when it has no account id. */
export function jiraUserOf(raw: unknown): JiraUser | undefined {
  const record = objectOf(raw)
  const accountId = stringOf(record?.accountId)
  if (!record || !accountId) return undefined
  return {
    accountId,
    displayName: stringOf(record.displayName) ?? accountId,
    emailAddress: stringOf(record.emailAddress) ?? null,
    avatarUrl: avatarOf(record.avatarUrls),
  }
}

function codeFor(status: number): JiraErrorCode {
  if (status === 400) return 'bad_request'
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (status === 404) return 'not_found'
  if (status === 429) return 'rate_limited'
  return status >= 500 ? 'unavailable' : 'jira_error'
}

/** Jira's own words: `errorMessages` and `errors` of its JSON error body, a `message`, or a short plain-text body. */
function jiraMessageOf(text: string, contentType: string | null): string | undefined {
  const trimmed = text.trim()
  if (!trimmed) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    // An HTML page (a proxy's or a login page) says nothing a person can use.
    if (/html/i.test(contentType ?? '') || trimmed.startsWith('<')) return undefined
    return trimmed.length <= 300 ? trimmed : `${trimmed.slice(0, 300)}…`
  }
  const record = objectOf(parsed)
  if (!record) return undefined
  const messages = [
    ...(Array.isArray(record.errorMessages) ? record.errorMessages : []),
    ...Object.entries(objectOf(record.errors) ?? {}).map(([field, message]) => (typeof message === 'string' ? `${field}: ${message}` : undefined)),
    record.message,
  ].filter((message): message is string => typeof message === 'string' && message.trim() !== '').map(message => message.trim())
  return messages.length ? messages.join(' ') : undefined
}

/** Retry-After as seconds or an HTTP date, else Jira's X-RateLimit-Reset timestamp; whole seconds from now. */
function retryAfterOf(headers: Headers, now = Date.now()): number | undefined {
  const retryAfter = headers.get('retry-after')?.trim()
  if (retryAfter) {
    if (/^\d+(\.\d+)?$/.test(retryAfter)) return Math.ceil(Number(retryAfter))
    const at = Date.parse(retryAfter)
    if (Number.isFinite(at)) return Math.max(0, Math.ceil((at - now) / 1000))
  }
  const reset = Date.parse(headers.get('x-ratelimit-reset')?.trim() ?? '')
  return Number.isFinite(reset) ? Math.max(0, Math.ceil((reset - now) / 1000)) : undefined
}

function describeCause(cause: unknown): string {
  if (!(cause instanceof Error)) return String(cause)
  const inner = cause.cause instanceof Error ? cause.cause.message : undefined
  return inner && inner !== cause.message ? `${cause.message} (${inner})` : cause.message
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function avatarOf(avatarUrls: unknown): string | null {
  const urls = objectOf(avatarUrls)
  return stringOf(urls?.['48x48']) ?? stringOf(urls?.['32x32']) ?? null
}
