// @vitest-environment happy-dom
import { layerRegistry, renderLayerPage } from '@crab-shack/platform-web/test'
import { describe, expect, it } from 'vitest'
import JiraIssuesPage from '../../app/pages/p/[workspace]/jira-issues/index.vue'
import { jiraList } from './jira-issues-fixtures'

const NO_CONNECTION = 'No Jira connection is set up for this project or for the whole instance.'

describe('Jira page', () => {
  it('shows the Jira panel and reads the list once the view is granted and the plugin is ready', async () => {
    const page = await renderLayerPage(JiraIssuesPage, {
      registry: layerRegistry({ accessLevel: 'read', tools: ['jira-issues.read'] }),
      api: { 'GET /workspaces/acme/jira-issues': jiraList([]) },
    })
    expect(page.gate()).toBe('ready')
    expect(page.byTestId('jira-issues-panel').exists()).toBe(true)
    expect(page.text()).toContain('Jira')
    expect(page.calls.map(call => call.path).filter(path => path.includes('jira-issues'))).toEqual(['/workspaces/acme/jira-issues'])
    page.unmount()
  })

  it('shows the lockout naming the missing Jira connection while the plugin is not ready', async () => {
    const page = await renderLayerPage(JiraIssuesPage, {
      registry: layerRegistry({ access: 'not-ready', reasons: [{ kind: 'connection', connectionType: 'jira', message: NO_CONNECTION }] }),
    })
    expect(page.gate()).toBe('not-ready')
    expect(page.text()).toContain(NO_CONNECTION)
    expect(page.byTestId('jira-issues-panel').exists()).toBe(false)
    expect(page.calls.map(call => call.path).filter(path => path.includes('jira-issues'))).toEqual([])
    page.unmount()
  })

  it('locks the page when the view is denied', async () => {
    const page = await renderLayerPage(JiraIssuesPage, { registry: layerRegistry({ access: 'denied' }) })
    expect(page.gate()).toBe('not-granted')
    expect(page.byTestId('jira-issues-panel').exists()).toBe(false)
    expect(page.calls.map(call => call.path).filter(path => path.includes('jira-issues'))).toEqual([])
    page.unmount()
  })
})
