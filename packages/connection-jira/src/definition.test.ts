import { checkConnectionHealth, createConnectionSecrets, resolveConnection, testConnection, testWorkspaceConnection } from '@crab-shack/platform-daemon'
import { testKit, type TestKit } from '@crab-shack/platform-daemon/testing'
import { CONNECTION_TARGETS_PATH, CONNECTION_TYPES_PATH, CONNECTION_USES_PATH, CONNECTIONS_PATH, connectionAccountFields, connectionTargetFields, type ApiErrorBody, type ConnectionResponse, type ConnectionTargetResponse, type ConnectionTypeListResponse, type ConnectionUseListResponse } from '@crab-shack/platform-sdk'
import { afterEach, describe, expect, it } from 'vitest'
import { JIRA_ACCESS, type JiraAccess } from './access'
import type { JiraConnect } from './client'
import { jiraConnectionType, jiraProjectKeys } from './connection-type'
import { jiraDefinition } from './definition'
import { fakeJira, type FakeJira } from './fake-jira'
import { createJiraRestClient, JiraApiError, type JiraCredentials } from './rest-client'
import { JIRA_CONNECTION_TYPE } from './wire'

let kit: TestKit | undefined
afterEach(async () => {
  await kit?.close()
  kit = undefined
})

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const connectionOf = async (res: Response) => ((await res.json()) as ConnectionResponse).connection
const errorCode = async (res: Response) => ({ status: res.status, code: ((await res.json()) as ApiErrorBody).error.code })

/** The instance's Jira: Ada's token reads ABC and DEF. */
const acme = () => fakeJira({ token: 'instance-token', projects: [{ id: '10000', key: 'ABC', name: 'Alphabet' }, { id: '10001', key: 'DEF', name: 'Defs' }] })
/** Another Jira site, which one project holds a connection of its own for. */
const other = () => fakeJira({
  site: 'https://other.atlassian.net',
  email: 'grace@example.com',
  token: 'own-token',
  myself: { accountId: '5b10ac8d82e05b22cc7d4ef5', displayName: 'Grace Hopper', avatarUrls: {} },
  projects: [{ id: '20000', key: 'OPS', name: 'Operations' }],
})

/** Opens real clients over the fake sites, each request going to the fake whose site it names, and records what was opened. */
function fakeConnect(...sites: FakeJira[]): JiraConnect & { opened: JiraCredentials[] } {
  const opened: JiraCredentials[] = []
  const fetch = (url: string, init: RequestInit) => (sites.find(site => new URL(url).origin === site.site) ?? sites[0]!).fetch(url, init)
  const connect = (credentials: JiraCredentials) => {
    opened.push(credentials)
    return createJiraRestClient(credentials, { fetch })
  }
  return Object.assign(connect, { opened })
}

const start = (connect: JiraConnect = fakeConnect(acme())) => (kit = testKit({ capabilities: [jiraDefinition({ connect })] }))
const accessOf = (kit: TestKit) => kit.platform.runtime.service(JIRA_ACCESS)!
const ada = { id: 'ada' }

describe('the Jira connection type', () => {
  it('boots as a definition with no manifest bringing the connection type its id names and the entry point', async () => {
    const { platform, admin } = start()
    const definition = jiraDefinition()
    expect(definition.manifest).toBeUndefined()
    expect(definition.connectionTypes?.map(type => type.id)).toEqual([definition.id])
    expect(definition.provides).toEqual([JIRA_ACCESS])
    expect(platform.connectionTypes.ids()).toContain(JIRA_CONNECTION_TYPE)
    expect(platform.capabilities.list().map(plugin => plugin.id)).not.toContain(JIRA_CONNECTION_TYPE)
    expect(platform.migrationSets.map(set => set.id)).toEqual(['platform'])
    expect(platform.runtime.service(JIRA_ACCESS)).toBeDefined()

    const { types } = (await (await admin.request(CONNECTION_TYPES_PATH)).json()) as ConnectionTypeListResponse
    expect(types.find(type => type.id === JIRA_CONNECTION_TYPE)).toMatchObject({
      name: 'Jira',
      owners: ['workspace', 'instance'],
      onePerOwner: true,
      targetName: 'Jira projects',
      configFields: [
        expect.objectContaining({ name: 'site', required: true }),
        expect.objectContaining({ name: 'email', required: true }),
        expect.objectContaining({ name: 'projectKeys', required: true, part: 'target' }),
      ],
      secretFields: [expect.objectContaining({ name: 'token', required: true })],
      broughtBy: { kind: 'connection' },
    })
  })

  it('declares the site, the email and the token as the account, and the project keys as the target', () => {
    const type = jiraConnectionType()
    expect(connectionAccountFields(type).map(field => field.name)).toEqual(['site', 'email'])
    expect(connectionTargetFields(type).map(field => field.name)).toEqual(['projectKeys'])
    expect(type.secretFields.map(field => field.name)).toEqual(['token'])
  })

  it('reads project keys separated by commas or spaces, once each', () => {
    expect(jiraProjectKeys('ABC, DEF  GHI,ABC')).toEqual(['ABC', 'DEF', 'GHI'])
    expect(jiraProjectKeys(undefined)).toEqual([])
  })

  it('refuses on save a site, an email or project keys it cannot use', async () => {
    const kit = start()
    const { slug } = kit.workspace()
    const create = (config: Record<string, unknown>, secrets: Record<string, string> = { token: 'instance-token' }) =>
      kit.admin.request(CONNECTIONS_PATH, json('POST', { type: JIRA_CONNECTION_TYPE, owner: 'workspace', workspace: slug, config, secrets }))
    const good = { site: 'https://acme.atlassian.net', email: 'ada@example.com', projectKeys: 'ABC' }
    const refused = { status: 422, code: 'invalid_config' }

    expect(await errorCode(await create({ ...good, site: 'http://acme.atlassian.net' }))).toEqual(refused)
    expect(await errorCode(await create({ ...good, site: 'https://api.atlassian.com' }))).toEqual(refused)
    expect(await errorCode(await create({ ...good, site: 'https://ada:secret@acme.atlassian.net' }))).toEqual(refused)
    expect(await errorCode(await create({ ...good, site: 'https://acme.atlassian.net/jira/software' }))).toEqual(refused)
    expect(await errorCode(await create({ ...good, email: 'ada' }))).toEqual(refused)
    expect(await errorCode(await create({ ...good, projectKeys: 'abc' }))).toEqual(refused)
    expect(await errorCode(await create({ ...good, projectKeys: 'ABC,' }))).toEqual(refused)
    // A project's own connection must name its keys; only the instance's may leave them out.
    expect(await errorCode(await create({ site: good.site, email: good.email }))).toEqual(refused)
    expect(await errorCode(await create(good, {}))).toEqual({ status: 422, code: 'invalid_secrets' })

    const created = await create({ ...good, site: 'acme.atlassian.net' })
    expect(created.status).toBe(201)
    expect(await connectionOf(created)).toMatchObject({ config: { site: 'acme.atlassian.net', email: 'ada@example.com', projectKeys: 'ABC' }, secrets: { token: 'set' }, health: null })
  })
})

describe('Test connection', () => {
  const testOf = async (kit: TestKit, id: string) => (await connectionOf(await kit.admin.request(`${CONNECTIONS_PATH}/${id}/test`, { method: 'POST' }))).health

  it('reports the signed-in person and the projects it can read', async () => {
    const kit = start()
    const created = await connectionOf(await kit.admin.request(CONNECTIONS_PATH, json('POST', {
      type: JIRA_CONNECTION_TYPE,
      owner: 'workspace',
      workspace: kit.workspace().slug,
      config: { site: 'acme.atlassian.net', email: 'ada@example.com', projectKeys: 'ABC, DEF' },
      secrets: { token: 'instance-token' },
    })))
    expect(await testOf(kit, created.id)).toEqual({ healthy: true, detail: 'Signed in to https://acme.atlassian.net as Ada Lovelace (ada@example.com) and can read ABC (Alphabet) and DEF (Defs).', checkedAt: expect.any(String) })
  })

  it('names a key the token cannot read, beside the ones it can', async () => {
    const kit = start()
    const connection = kit.connection({ type: JIRA_CONNECTION_TYPE, workspace: kit.workspace(), config: { site: 'https://acme.atlassian.net', email: 'ada@example.com', projectKeys: 'ABC XYZ' }, secrets: { token: 'instance-token' } })
    const health = await testOf(kit, connection.id)
    expect(health).toMatchObject({ healthy: false })
    expect(health && !health.healthy && health.reason).toBe(
      'Signed in to https://acme.atlassian.net as Ada Lovelace (ada@example.com) and can read ABC (Alphabet), but cannot read XYZ. '
      + 'Jira returned 404 for project XYZ: No project could be found with key \'XYZ\' (check that it exists and that the token\'s owner can see it).',
    )
  })

  it('names a rejected token without repeating it', async () => {
    const kit = start()
    const connection = kit.connection({ type: JIRA_CONNECTION_TYPE, workspace: kit.workspace(), config: { site: 'https://acme.atlassian.net', email: 'ada@example.com', projectKeys: 'ABC' }, secrets: { token: 'revoked-token' } })
    const health = await testOf(kit, connection.id)
    expect(health).toMatchObject({ healthy: false, reason: expect.stringContaining('Jira returned 401 for the signed-in person') })
    expect(JSON.stringify(health)).not.toContain('revoked-token')
  })

  it('is unhealthy without opening a client when no token can be read', async () => {
    const connect = fakeConnect(acme())
    const config = { site: 'https://acme.atlassian.net', email: 'ada@example.com', projectKeys: 'ABC' }
    expect(await checkConnectionHealth(jiraConnectionType(connect), { config, secrets: { get: () => undefined } })).toEqual({ healthy: false, reason: 'No Jira API token is set.' })
    expect(connect.opened).toEqual([])
  })

  it('checks the instance\'s account alone, and each project on its own keys with the instance\'s token', async () => {
    const connect = fakeConnect(acme())
    const kit = start(connect)
    const [asItIs, readable, unreadable] = [kit.workspace(), kit.workspace(), kit.workspace()]

    const instance = await connectionOf(await kit.admin.request(CONNECTIONS_PATH, json('POST', {
      type: JIRA_CONNECTION_TYPE,
      owner: 'instance',
      config: { site: 'https://acme.atlassian.net', email: 'ada@example.com' },
      secrets: { token: 'instance-token' },
    })))
    expect(await testOf(kit, instance.id)).toMatchObject({ healthy: true, detail: 'Signed in to https://acme.atlassian.net as Ada Lovelace (ada@example.com). No Jira project keys are named here, so none was read.' })

    const target = async (workspace: { slug: string }, projectKeys: string) => {
      const res = await kit.admin.request(CONNECTION_TARGETS_PATH, json('POST', { type: JIRA_CONNECTION_TYPE, workspace: workspace.slug, config: { projectKeys } }))
      expect(res.status).toBe(201)
      const { target } = (await res.json()) as ConnectionTargetResponse
      return ((await (await kit.admin.request(`${CONNECTION_TARGETS_PATH}/${target.id}/test`, { method: 'POST' })).json()) as ConnectionTargetResponse).target.health
    }
    expect(await target(readable, 'DEF')).toMatchObject({ healthy: true, detail: 'Signed in to https://acme.atlassian.net as Ada Lovelace (ada@example.com) and can read DEF (Defs).' })
    expect(await target(unreadable, 'SECRET')).toMatchObject({ healthy: false, reason: expect.stringContaining('but cannot read SECRET') })
    expect(connect.opened.every(credentials => credentials.token === 'instance-token')).toBe(true)

    const { uses } = (await (await kit.admin.request(`${CONNECTION_USES_PATH}?type=${JIRA_CONNECTION_TYPE}`)).json()) as ConnectionUseListResponse
    expect(uses.map(use => [use.workspaceSlug, use.state, use.ready])).toEqual([[asItIs.slug, 'instance', false], [readable.slug, 'target', true], [unreadable.slug, 'target', false]])
    expect(uses[0]!.reason).toBe('The Jira connection for the whole instance names no Jira project keys for this workspace; supply it for this workspace, or give it a Jira connection of its own.')
    expect(createConnectionSecrets(kit.deps.secretsReader, resolveConnection(kit.deps, readable.id, JIRA_CONNECTION_TYPE)!.id, jiraConnectionType()).get('token')).toBe('instance-token')
  })
})

describe('JIRA_ACCESS, the one way to a signed-in client', () => {
  const instanceAccount = (kit: TestKit, config: Record<string, unknown> = {}) =>
    kit.connection({ type: JIRA_CONNECTION_TYPE, config: { site: 'https://acme.atlassian.net', email: 'ada@example.com', ...config }, secrets: { token: 'instance-token' } })

  it('answers a project\'s own connection, signed in on its own site', async () => {
    const acmeJira = acme()
    const otherJira = other()
    const kit = start(fakeConnect(acmeJira, otherJira))
    instanceAccount(kit, { projectKeys: 'ABC' })
    const project = kit.workspace()
    const own = kit.connection({ type: JIRA_CONNECTION_TYPE, workspace: project, config: { site: 'other.atlassian.net', email: 'grace@example.com', projectKeys: 'OPS' }, secrets: { token: 'own-token' } })

    const access = accessOf(kit).forProject({ workspaceId: project.id, person: ada })
    expect(access).toMatchObject({ ok: true, projectKeys: ['OPS'], connection: { id: own.id, owner: 'workspace', state: 'own' } })
    // Getting the client never calls Jira; the client does once used.
    expect(otherJira.requests).toEqual([])
    if (!access.ok) throw new Error(access.message)
    expect(access.client.site).toBe('https://other.atlassian.net')
    expect(await access.client.myself()).toMatchObject({ displayName: 'Grace Hopper', emailAddress: null })
    expect(await access.client.project('OPS')).toMatchObject({ key: 'OPS', name: 'Operations' })
    expect(acmeJira.requests).toEqual([])
  })

  it('answers the keys a project names on the instance\'s account, signed in with the instance\'s token', async () => {
    const acmeJira = acme()
    const kit = start(fakeConnect(acmeJira))
    const instance = instanceAccount(kit)
    const project = kit.workspace()
    kit.connectionTarget({ type: JIRA_CONNECTION_TYPE, workspace: project, config: { projectKeys: 'DEF, ABC' } })

    const access = accessOf(kit).forProject({ workspaceId: project.id, person: ada })
    expect(access).toMatchObject({ ok: true, projectKeys: ['DEF', 'ABC'], connection: { id: instance.id, owner: 'instance', state: 'target' } })
    if (!access.ok) throw new Error(access.message)
    expect(await access.client.myself()).toMatchObject({ displayName: 'Ada Lovelace' })
    expect(acmeJira.requests.map(request => request.headers.get('authorization'))).toEqual([`Basic ${Buffer.from('ada@example.com:instance-token').toString('base64')}`])
  })

  it('answers the instance\'s connection as it is for a project that names nothing, when the instance names keys', async () => {
    const kit = start()
    instanceAccount(kit, { projectKeys: 'ABC' })
    const access = accessOf(kit).forProject({ workspaceId: kit.workspace().id, person: ada })
    expect(access).toMatchObject({ ok: true, projectKeys: ['ABC'], connection: { owner: 'instance', state: 'instance' } })
  })

  it('says why there is none, with the reason a person can act on', async () => {
    const kit = start()
    const access = accessOf(kit)
    const forProject = (workspace: { id: string }) => access.forProject({ workspaceId: workspace.id, person: ada })

    const nothing = kit.workspace()
    expect(forProject(nothing)).toEqual({ ok: false, reason: 'no_connection', message: 'No Jira connection is set up for this workspace or for the whole instance.' })
    expect(access.forProject({ workspaceId: 'no-such-workspace', person: ada })).toMatchObject({ ok: false, reason: 'no_connection' })

    const keysOnly = kit.workspace()
    kit.connectionTarget({ type: JIRA_CONNECTION_TYPE, workspace: keysOnly, config: { projectKeys: 'ABC' } })
    expect(forProject(keysOnly)).toMatchObject({ ok: false, reason: 'no_account', message: expect.stringContaining('no Jira connection is set up for the whole instance') })

    const instance = instanceAccount(kit)
    expect(forProject(nothing)).toMatchObject({ ok: false, reason: 'no_project_keys', message: expect.stringContaining('names no Jira project keys for this workspace') })

    const untested = kit.workspace()
    kit.connectionTarget({ type: JIRA_CONNECTION_TYPE, workspace: untested, config: { projectKeys: 'ABC' }, health: null })
    expect(forProject(untested)).toMatchObject({ ok: false, reason: 'not_tested' })

    const unhealthy = kit.workspace()
    kit.connectionTarget({ type: JIRA_CONNECTION_TYPE, workspace: unhealthy, config: { projectKeys: 'XYZ' }, health: { healthy: false, reason: 'Signed in, but cannot read XYZ.' } })
    expect(forProject(unhealthy)).toEqual({ ok: false, reason: 'unhealthy', message: 'The Jira connection is unhealthy: Signed in, but cannot read XYZ.' })

    const noToken = kit.workspace()
    const lost = kit.connection({ type: JIRA_CONNECTION_TYPE, workspace: noToken, config: { site: 'https://acme.atlassian.net', email: 'ada@example.com', projectKeys: 'ABC' } })
    // The token is required, so nothing the routes accept leaves it unset; a secrets store that lost it does.
    kit.platform.secrets.delete(`connection:${lost.id}`, 'token')
    expect(forProject(noToken)).toMatchObject({ ok: false, reason: 'no_token', message: 'The Jira connection is missing the secret \'token\'.' })

    // The instance's new connection cleared the stored check of the keys named before it, so they wait for a test.
    expect(forProject(keysOnly)).toMatchObject({ ok: false, reason: 'not_tested' })
    expect(resolveConnection(kit.deps, keysOnly.id, JIRA_CONNECTION_TYPE)).toMatchObject({ id: instance.id, state: 'target' })
  })

  it('says the token cannot be read while the daemon runs without its secrets key', async () => {
    const first = start()
    const project = first.workspace()
    first.connection({ type: JIRA_CONNECTION_TYPE, workspace: project, config: { site: 'https://acme.atlassian.net', email: 'ada@example.com', projectKeys: 'ABC' }, secrets: { token: 'instance-token' } })
    kit = await first.restart({ lockedSecrets: true })
    expect(accessOf(kit).forProject({ workspaceId: project.id, person: ada })).toMatchObject({ ok: false, reason: 'token_unreadable', message: expect.stringContaining('The Jira API token could not be read') })
  })

  it('says a stored account cannot make a client', () => {
    const kit = start(() => {
      throw new JiraApiError('invalid_site', 'The Jira site \'acme\' is not an address.')
    })
    instanceAccount(kit, { projectKeys: 'ABC' })
    expect(accessOf(kit).forProject({ workspaceId: kit.workspace().id, person: ada })).toEqual({ ok: false, reason: 'invalid_account', message: 'The Jira site \'acme\' is not an address.' })
  })

  it('gives every person the same answer, since the connection holds one token', async () => {
    const kit = start()
    instanceAccount(kit, { projectKeys: 'ABC' })
    const project = kit.workspace()
    const answer = (access: JiraAccess, id: string) => {
      const result = access.forProject({ workspaceId: project.id, person: { id } })
      return result.ok ? { projectKeys: result.projectKeys, connection: result.connection, site: result.client.site } : result
    }
    expect(answer(accessOf(kit), kit.actor().actor.id)).toEqual(answer(accessOf(kit), kit.admin.actor.id))
  })

  it('reflects a project moving from the instance\'s connection to its own', async () => {
    const kit = start(fakeConnect(acme(), other()))
    instanceAccount(kit, { projectKeys: 'ABC' })
    const project = kit.workspace()
    expect(accessOf(kit).forProject({ workspaceId: project.id, person: ada })).toMatchObject({ ok: true, connection: { state: 'instance' } })
    const own = kit.connection({ type: JIRA_CONNECTION_TYPE, workspace: project, config: { site: 'https://other.atlassian.net', email: 'grace@example.com', projectKeys: 'OPS' }, secrets: { token: 'own-token' }, health: null })
    expect(accessOf(kit).forProject({ workspaceId: project.id, person: ada })).toMatchObject({ ok: false, reason: 'not_tested' })
    expect((await testWorkspaceConnection(kit.deps, project.id, JIRA_CONNECTION_TYPE))?.health).toMatchObject({ healthy: true })
    expect(accessOf(kit).forProject({ workspaceId: project.id, person: ada })).toMatchObject({ ok: true, projectKeys: ['OPS'], connection: { id: own.id, state: 'own' } })
    expect((await testConnection(kit.deps, own.id)).health).toMatchObject({ healthy: true, detail: expect.stringContaining('Grace Hopper and can read OPS (Operations)') })
  })
})
