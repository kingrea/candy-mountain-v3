import { createJiraRestClient, fakeJira, jiraDefinition } from '@candy-mountain/connection-jira'
import { NONE_ACCESS_LEVEL, type RegistryPlugin, type RegistryResponse } from '@crab-shack/platform-sdk'
import { testKit, type TestKit } from '@crab-shack/platform-daemon/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { jiraIssuesDefinition } from './definition'
import { jiraIssuesPlugin } from './manifest'
import { JIRA_CONNECTION, JIRA_ISSUES_COMMENT_TOOL, JIRA_ISSUES_READ_TOOL, JIRA_ISSUES_VIEW, JIRA_ISSUES_WRITE_TOOL } from './wire'

// The real connection package over a fake Jira that nothing here calls: readiness only reads the stored health.
const jira = fakeJira()
const jiraConnection = jiraDefinition({ connect: credentials => createJiraRestClient(credentials, { fetch: jira.fetch }) })
const jiraConfig = { site: jira.site, email: jira.email, projectKeys: 'ABC' }

let kit: TestKit | undefined
afterEach(async () => {
  await kit?.close()
  kit = undefined
})

const start = () => (kit = testKit({ capabilities: [jiraConnection, jiraIssuesDefinition()] }))

async function registryPlugin(kit: TestKit, slug: string, actor = kit.admin): Promise<RegistryPlugin | undefined> {
  const res = await actor.request(`/workspaces/${slug}/registry`)
  expect(res.status).toBe(200)
  return ((await res.json()) as RegistryResponse).plugins.find(plugin => plugin.id === jiraIssuesPlugin.id)
}

describe('the Jira issues manifest', () => {
  it('declares the one view, the required Jira connection, the platform\'s session store, the optional session runtime and the three tools', () => {
    expect(jiraIssuesPlugin.label).toBe('Jira')
    expect(jiraIssuesPlugin.views).toEqual([expect.objectContaining({ id: JIRA_ISSUES_VIEW, label: 'Jira', path: 'jira-issues' })])
    expect(jiraIssuesPlugin.needs).toEqual([
      { kind: 'connection', id: 'jira', strength: 'required' },
      { kind: 'plugin', id: 'threads', strength: 'required' },
      { kind: 'plugin', id: 'acp', strength: 'optional', workspace: false, package: '@crab-shack/plugin-acp' },
    ])
    expect(jiraIssuesPlugin.tools.map(tool => tool.id)).toEqual(['jira-issues.read', 'jira-issues.write', 'jira-issues.comment'])
  })

  it('offers none, read and write: read sees the view and reads, write does everything', () => {
    const levels = Object.fromEntries(jiraIssuesPlugin.accessLevels.map(level => [level.name, { views: level.views, tools: Object.keys(level.tools) }]))
    expect(levels).toEqual({
      [NONE_ACCESS_LEVEL]: { views: [], tools: [] },
      read: { views: [JIRA_ISSUES_VIEW], tools: [JIRA_ISSUES_READ_TOOL] },
      write: { views: [JIRA_ISSUES_VIEW], tools: [JIRA_ISSUES_READ_TOOL, JIRA_ISSUES_WRITE_TOOL, JIRA_ISSUES_COMMENT_TOOL] },
    })
  })
})

describe('the Jira issues definition', () => {
  it('boots with no tables of its own', () => {
    const { platform } = start()
    expect(platform.capabilities.list().map(plugin => plugin.id)).toEqual(['jira-issues'])
    expect(platform.migrationSets.map(set => set.id)).toEqual(['platform'])
  })

  it('refuses to boot without the Jira connection type', () => {
    expect(() => (kit = testKit({ capabilities: [jiraIssuesDefinition()] }))).toThrow(/jira/)
  })

  it('is not ready while the workspace has no Jira connection, naming it', async () => {
    const kit = start()
    const { slug } = kit.workspace()
    const plugin = await registryPlugin(kit, slug)
    expect(plugin?.ready).toBe(false)
    expect(plugin?.reasons).toEqual([{ kind: 'connection', connectionType: 'jira', message: 'No Jira connection is set up for this workspace or for the whole instance.' }])
  })

  it('is not ready on an untested or unhealthy Jira connection', async () => {
    const kit = start()
    const untested = kit.workspace({ slug: 'untested' })
    const unhealthy = kit.workspace({ slug: 'unhealthy' })
    kit.connection({ type: JIRA_CONNECTION, workspace: untested, config: jiraConfig, health: null })
    kit.connection({ type: JIRA_CONNECTION, workspace: unhealthy, config: jiraConfig, health: { healthy: false, reason: 'The token was refused.' } })

    expect((await registryPlugin(kit, untested.slug))?.reasons.map(reason => reason.message)).toEqual(['The Jira connection has not been tested since it was last changed; run its connection test.'])
    expect((await registryPlugin(kit, unhealthy.slug))?.reasons.map(reason => reason.message)).toEqual(['The Jira connection is unhealthy: The token was refused.'])
  })

  it('is ready on a healthy Jira connection of the workspace or of the whole instance', async () => {
    const kit = start()
    const own = kit.workspace({ slug: 'own' })
    kit.connection({ type: JIRA_CONNECTION, workspace: own, config: jiraConfig })
    expect(await registryPlugin(kit, own.slug)).toMatchObject({ ready: true, reasons: [] })

    const shared = kit.workspace({ slug: 'shared' })
    expect((await registryPlugin(kit, shared.slug))?.ready).toBe(false)
    kit.connection({ type: JIRA_CONNECTION, config: jiraConfig })
    expect(await registryPlugin(kit, shared.slug)).toMatchObject({ ready: true, reasons: [] })
  })

  it('shows the view and grants the tools by access level', async () => {
    const kit = start()
    const { slug } = kit.workspace()
    kit.connection({ type: JIRA_CONNECTION, config: jiraConfig })

    const reader = await registryPlugin(kit, slug, kit.actor({ accessLevels: { 'jira-issues': 'read' } }))
    expect(reader).toMatchObject({ accessLevel: 'read', views: [JIRA_ISSUES_VIEW], tools: [JIRA_ISSUES_READ_TOOL] })

    const writer = await registryPlugin(kit, slug, kit.actor({ accessLevels: { 'jira-issues': 'write' } }))
    expect(writer).toMatchObject({ accessLevel: 'write', views: [JIRA_ISSUES_VIEW] })
    expect(writer?.tools.toSorted()).toEqual([JIRA_ISSUES_COMMENT_TOOL, JIRA_ISSUES_READ_TOOL, JIRA_ISSUES_WRITE_TOOL])

    const outsider = await registryPlugin(kit, slug, kit.actor())
    expect(outsider?.views ?? []).toEqual([])
  })
})
