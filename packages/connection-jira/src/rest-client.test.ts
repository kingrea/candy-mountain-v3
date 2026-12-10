import { describe, expect, it } from 'vitest'
import { fakeJira, jiraError, jiraJson, type FakeJira, type FakeJiraOptions } from './fake-jira'
import { createJiraRestClient, JiraApiError, normaliseJiraSite, type JiraErrorCode, type JiraRestClient } from './rest-client'

const TOKEN = 'ATATT3xFfGF0-secret-token'

function setup(options: FakeJiraOptions = {}, credentials: Partial<{ site: string; email: string; token: string }> = {}): { jira: FakeJira; client: JiraRestClient } {
  const jira = fakeJira({ token: TOKEN, ...options })
  const client = createJiraRestClient({ site: jira.site, email: jira.email, token: jira.token, ...credentials }, { fetch: jira.fetch })
  return { jira, client }
}

/** The JiraApiError a call rejects with, checked to hold neither the token nor the authorization header anywhere. */
async function failure(call: Promise<unknown>, secrets: string[] = [TOKEN]): Promise<JiraApiError> {
  const error = await call.then(() => undefined, (thrown: unknown) => thrown)
  expect(error).toBeInstanceOf(JiraApiError)
  const everything = `${String(error)} ${JSON.stringify(error)} ${(error as Error).stack ?? ''}`
  for (const secret of secrets) expect(everything).not.toContain(secret)
  expect(everything).not.toContain(Buffer.from(`ada@example.com:${TOKEN}`).toString('base64'))
  return error as JiraApiError
}

describe('the Jira REST client', () => {
  it('signs in with a good token and says who it signs in as', async () => {
    const { jira, client } = setup()
    expect(await client.myself()).toEqual({
      accountId: '5b10a2844c20165700ede21g',
      displayName: 'Ada Lovelace',
      emailAddress: 'ada@example.com',
      avatarUrl: 'https://acme.atlassian.net/avatar/ada-48.png',
    })
    const [request] = jira.requests
    expect(request?.url.toString()).toBe('https://acme.atlassian.net/rest/api/3/myself')
    expect(request?.headers.get('authorization')).toBe(`Basic ${Buffer.from(`ada@example.com:${TOKEN}`).toString('base64')}`)
    expect(request?.headers.get('accept')).toBe('application/json')
  })

  it('answers a null email when the person hides it', async () => {
    const { client } = setup({ myself: { accountId: 'abc', displayName: 'Hidden' } })
    expect(await client.myself()).toEqual({ accountId: 'abc', displayName: 'Hidden', emailAddress: null, avatarUrl: null })
  })

  it('reads one project by key', async () => {
    const { jira, client } = setup()
    expect(await client.project('ABC')).toEqual({
      id: '10000',
      key: 'ABC',
      name: 'Alphabet',
      avatarUrl: 'https://acme.atlassian.net/rest/api/3/universal_avatar/view/type/project/avatar/10000',
      url: 'https://acme.atlassian.net/browse/ABC',
    })
    expect(jira.requests.at(-1)?.url.pathname).toBe('/rest/api/3/project/ABC')
  })

  it('refuses a rejected token as unauthorized, without the token in the error', async () => {
    const { client } = setup({}, { token: 'ATATT-wrong-token' })
    const error = await failure(client.myself(), ['ATATT-wrong-token', TOKEN])
    expect(error).toMatchObject({ code: 'unauthorized', status: 401, jiraMessage: 'Client must be authenticated to access this resource.' })
    expect(error.message).toBe('Jira returned 401 for the signed-in person: Client must be authenticated to access this resource (check the email and API token; the token may have expired or been revoked).')
  })

  it('answers not_found for an unknown project, with Jira\'s message', async () => {
    const { client } = setup()
    const error = await failure(client.project('NOPE'))
    expect(error).toMatchObject({ code: 'not_found', status: 404, jiraMessage: 'No project could be found with key \'NOPE\'.' })
    expect(error.message).toContain('Jira returned 404 for project NOPE')
  })

  it('carries how long Jira said to wait when it rate-limits', async () => {
    const { client } = setup({ handle: () => jiraError(429, ['Rate limit exceeded.'], { 'retry-after': '17' }) })
    const error = await failure(client.myself())
    expect(error).toMatchObject({ code: 'rate_limited', status: 429, retryAfterSeconds: 17, jiraMessage: 'Rate limit exceeded.' })
    expect(error.message).toBe('Jira returned 429 for the signed-in person: Rate limit exceeded (Jira asked to wait 17 s).')
  })

  it('reads the wait from X-RateLimit-Reset when Retry-After is missing', async () => {
    const reset = new Date(Date.now() + 30_000).toISOString()
    const { client } = setup({ handle: () => new Response('', { status: 429, headers: { 'x-ratelimit-reset': reset } }) })
    const error = await failure(client.myself())
    expect(error.code).toBe('rate_limited')
    expect(error.retryAfterSeconds).toBeGreaterThanOrEqual(29)
    expect(error.retryAfterSeconds).toBeLessThanOrEqual(31)
  })

  it('answers unreachable when the site cannot be reached, without the token', async () => {
    const client = createJiraRestClient({ site: 'https://acme.atlassian.net', email: 'ada@example.com', token: TOKEN }, {
      fetch: async (_url, init) => {
        throw new TypeError(`fetch failed for ${String((init.headers as Record<string, string>).Authorization)} ${TOKEN}`, { cause: new Error('getaddrinfo ENOTFOUND acme.atlassian.net') })
      },
    })
    const error = await failure(client.myself())
    expect(error).toMatchObject({ code: 'unreachable', status: undefined })
    expect(error.message).toContain('Could not reach Jira at https://acme.atlassian.net for the signed-in person')
    expect(error.message).toContain('getaddrinfo ENOTFOUND acme.atlassian.net')
    expect(error.message).toContain('[redacted]')
  })

  it('gives each failure a distinct code', async () => {
    const codeOf = async (response: () => Response, call: (client: JiraRestClient) => Promise<unknown> = client => client.myself()) => {
      const { client } = setup({ handle: response })
      return (await failure(call(client))).code
    }
    const codes: JiraErrorCode[] = [
      (await failure(setup({}, { token: 'wrong' }).client.myself(), ['wrong'])).code,
      await codeOf(() => jiraError(403, ['You do not have permission.'])),
      (await failure(setup().client.project('NOPE'))).code,
      await codeOf(() => jiraError(429, [])),
      await codeOf(() => jiraError(400, ['Error in the JQL Query.'])),
      await codeOf(() => jiraError(409, ['Conflict.'])),
      await codeOf(() => jiraError(503, ['Down for maintenance.'], { 'retry-after': '60' })),
      await codeOf(() => new Response('<html>Not Jira</html>', { status: 200, headers: { 'content-type': 'text/html' } })),
      (await failure(createJiraRestClient({ site: 'https://acme.atlassian.net', email: 'a@b.c', token: TOKEN }, { fetch: () => Promise.reject(new TypeError('fetch failed')) }).myself())).code,
    ]
    expect(codes).toEqual(['unauthorized', 'forbidden', 'not_found', 'rate_limited', 'bad_request', 'jira_error', 'unavailable', 'invalid_response', 'unreachable'])
  })

  it('says to solve a CAPTCHA when Jira asks for one', async () => {
    const { client } = setup({ handle: () => new Response('', { status: 403, headers: { 'x-seraph-loginreason': 'AUTHENTICATION_DENIED' } }) })
    const error = await failure(client.myself())
    expect(error.code).toBe('forbidden')
    expect(error.message).toContain('CAPTCHA')
  })

  it('keeps Jira\'s field errors and the Retry-After of a 503', async () => {
    const { client } = setup({ handle: () => jiraError(503, ['Down.'], { 'retry-after': '60' }, { jql: 'bad' }) })
    expect(await failure(client.myself())).toMatchObject({ code: 'unavailable', status: 503, retryAfterSeconds: 60, jiraMessage: 'Down. jql: bad' })
  })

  it('redacts the token when Jira echoes it back', async () => {
    const { client } = setup({ handle: () => jiraError(400, [`The value ${TOKEN} is not allowed.`]) })
    const error = await failure(client.myself())
    expect(error.jiraMessage).toBe('The value [redacted] is not allowed.')
  })

  it('answers invalid_response for JSON without what was asked for', async () => {
    const { client } = setup({ handle: () => jiraJson({ hello: 'world' }) })
    expect((await failure(client.myself())).code).toBe('invalid_response')
    expect((await failure(client.project('ABC'))).code).toBe('invalid_response')
  })

  it('honours an abort signal before and during a request, rejecting with its reason', async () => {
    const before = new AbortController()
    before.abort(new Error('stopped'))
    const { jira, client } = setup()
    await expect(client.myself({ signal: before.signal })).rejects.toThrow('stopped')
    expect(jira.requests).toEqual([])

    const during = new AbortController()
    const hanging = createJiraRestClient({ site: 'acme.atlassian.net', email: 'ada@example.com', token: TOKEN }, {
      fetch: (_url, init) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
    })
    const pending = hanging.project('ABC', { signal: during.signal })
    during.abort(new Error('the check was cancelled'))
    await expect(pending).rejects.toThrow('the check was cancelled')
  })

  it('never retries on its own', async () => {
    const { jira, client } = setup({ handle: () => jiraError(503, ['Down.'], { 'retry-after': '1' }) })
    await failure(client.myself())
    expect(jira.requests).toHaveLength(1)
  })

  it('makes any signed-in request with a query and a JSON body', async () => {
    const { jira, client } = setup({ handle: request => (request.url.pathname === '/rest/api/3/search/jql' ? jiraJson({ issues: [], body: request.body }) : undefined) })
    const answer = await client.request<{ issues: unknown[]; body: unknown }>('/rest/api/3/search/jql', { method: 'POST', query: { expand: ['names', 'schema'], skip: undefined }, body: { jql: 'project = ABC' } })
    expect(answer).toEqual({ issues: [], body: { jql: 'project = ABC' } })
    const request = jira.requests.at(-1)!
    expect(request.method).toBe('POST')
    expect(request.url.search).toBe('?expand=names&expand=schema')
    expect(request.headers.get('content-type')).toBe('application/json')
  })

  it('answers undefined for an empty success', async () => {
    const { client } = setup({ handle: () => new Response(null, { status: 204 }) })
    expect(await client.request('/rest/api/3/issue/ABC-1', { method: 'PUT', body: {} })).toBeUndefined()
  })

  it('refuses a path that leaves the site, before sending anything', async () => {
    const { jira, client } = setup()
    expect(await failure(client.request('https://evil.example/rest/api/3/myself'))).toMatchObject({ code: 'bad_request', status: undefined })
    expect(await failure(client.project('  '))).toMatchObject({ code: 'bad_request' })
    expect(jira.requests).toEqual([])
  })
})

describe('creating a Jira REST client', () => {
  it('normalises the site to its https origin', () => {
    expect(normaliseJiraSite('acme.atlassian.net')).toBe('https://acme.atlassian.net')
    expect(normaliseJiraSite(' https://acme.atlassian.net/jira/software/projects/ABC/boards/1?x=1 ')).toBe('https://acme.atlassian.net')
    expect(normaliseJiraSite('https://jira.acme.com/')).toBe('https://jira.acme.com')
  })

  it.each([
    ['', 'No Jira site is set'],
    ['http://acme.atlassian.net', 'is not an https address'],
    ['https://ada:secret@acme.atlassian.net', 'holds a user name or password'],
    ['https://api.atlassian.com/ex/jira/abc', 'API gateway'],
    ['https://exa mple', 'is not an address'],
  ])('refuses the site %j as invalid_site', (site, reason) => {
    expect(() => createJiraRestClient({ site, email: 'ada@example.com', token: TOKEN })).toThrow(expect.objectContaining({ code: 'invalid_site', message: expect.stringContaining(reason) }))
  })

  it('refuses missing credentials as missing_credentials', () => {
    expect(() => createJiraRestClient({ site: 'acme.atlassian.net', email: ' ', token: TOKEN })).toThrow(expect.objectContaining({ code: 'missing_credentials' }))
    expect(() => createJiraRestClient({ site: 'acme.atlassian.net', email: 'ada@example.com', token: '' })).toThrow(expect.objectContaining({ code: 'missing_credentials' }))
  })

  it('keeps the token off the client object', () => {
    const { client } = setup()
    expect(JSON.stringify(client)).not.toContain(TOKEN)
    expect(Object.keys(client).sort()).toEqual(['myself', 'project', 'request', 'site'])
  })
})
