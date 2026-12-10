// @vitest-environment happy-dom
import { layerApiError, layerRegistry, renderLayerPage, type LayerApiCall, type LayerPage } from '@crab-shack/platform-web/test'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import Page from '../../app/pages/p/[workspace]/jira-issues/index.vue'
import List from '../../app/components/List.vue'
import type { JiraIssueListResponse } from '../../src/wire'
import { jiraIssue, jiraList, showingEveryone, sprintList } from './jira-issues-fixtures'

// Written when every open issue showed: the people filter, which starts on just me, is set to everyone.
const JiraIssuesPage = showingEveryone(Page)
const JiraIssuesList = showingEveryone(List)

const LIST = 'GET /workspaces/acme/jira-issues'
const registry = layerRegistry({ accessLevel: 'read', tools: ['jira-issues.read'] })

function listCalls(page: LayerPage): LayerApiCall[] {
  return page.calls.filter(call => call.path === '/workspaces/acme/jira-issues')
}

function groupTitles(page: LayerPage): string[] {
  return page.findAll('[data-testid="jira-issues-group-title"]').map(title => title.text())
}

function group(page: LayerPage, key: string) {
  return page.find(`[data-testid="jira-issues-group"][data-group-key="${key}"]`)
}

function rowKeys(page: LayerPage, groupKey: string): string[] {
  return group(page, groupKey).findAll('[data-testid="jira-issues-row"]').map(row => row.attributes('data-issue-key')!)
}

async function renderList(answer: unknown) {
  return renderLayerPage(JiraIssuesPage, { registry, api: { [LIST]: answer } })
}

describe('Jira issue list', () => {
  it('groups the issues by sprint: active first, future sprints by start, then Backlog', async () => {
    const page = await renderList(sprintList())
    expect(page.gate()).toBe('ready')
    expect(groupTitles(page)).toEqual(['Sprint 7', 'Sprint 8', 'Sprint 9', 'Someday', 'Backlog'])
    expect(rowKeys(page, 'sprint:7')).toEqual(['ABC-1', 'ABC-3'])
    expect(rowKeys(page, 'sprint:9')).toEqual(['ABC-7'])
    expect(rowKeys(page, 'sprint:8')).toEqual(['ABC-9'])
    expect(rowKeys(page, 'sprint:3')).toEqual(['ABC-6'])
    expect(rowKeys(page, 'sprint:none')).toEqual(['ABC-4'])
    expect(group(page, 'sprint:7').find('[data-testid="jira-issues-group-detail"]').text()).toMatch(/^Active · /)
    expect(listCalls(page)).toHaveLength(1)
    page.unmount()
  })

  it('shows open and total counts per group, done issues hidden but counted', async () => {
    const page = await renderList(sprintList())
    expect(group(page, 'sprint:7').find('[data-testid="jira-issues-group-counts"]').text()).toBe('2 open / 3 total')
    expect(group(page, 'sprint:none').find('[data-testid="jira-issues-group-counts"]').text()).toBe('1 open / 2 total')
    expect(page.find('[data-issue-key="ABC-2"]').exists()).toBe(false)
    expect(page.find('[data-issue-key="ABC-5"]').exists()).toBe(false)
    page.unmount()
  })

  it('shows each row’s key, summary, type, status, priority and assignee', async () => {
    const page = await renderList(sprintList())
    const row = page.find('[data-issue-key="ABC-1"]')
    expect(row.find('[data-testid="jira-issues-row-key"]').text()).toBe('ABC-1')
    expect(row.find('[data-testid="jira-issues-row-summary"]').text()).toBe('Fix the login redirect')
    expect(row.find('[data-testid="jira-issues-row-type"]').text()).toBe('Bug')
    expect(row.find('[data-testid="jira-issues-row-status"]').attributes('label')).toBe('In Progress')
    expect(row.find('[data-testid="jira-issues-row-status"]').attributes('color')).toBe('info')
    expect(row.find('[data-testid="jira-issues-row-priority"]').text()).toBe('Highest')
    expect(row.find('[data-testid="jira-issues-row-assignee"]').text()).toBe('Alex Other')
    const unassigned = page.find('[data-issue-key="ABC-6"]')
    expect(unassigned.find('[data-testid="jira-issues-row-assignee"]').text()).toBe('Unassigned')
    expect(unassigned.find('[data-testid="jira-issues-row-priority"]').text()).toBe('No priority')
    page.unmount()
  })

  it('asks to open an issue when its row is clicked', async () => {
    const onOpen = vi.fn()
    const page = await renderLayerPage(JiraIssuesList, { registry, api: { [LIST]: sprintList() }, props: { slug: 'acme', onOpen } })
    await page.find('[data-issue-key="ABC-3"]').trigger('click')
    await page.find('[data-issue-key="ABC-1"] [data-testid="jira-issues-row-summary"]').trigger('click')
    expect(onOpen.mock.calls).toEqual([['ABC-3'], ['ABC-1']])
    page.unmount()
  })

  it('collapses a group and keeps it collapsed through a re-read and a trip elsewhere in the project', async () => {
    // The project's router shows the page only at its own address: leaving it unmounts the page, coming back mounts it anew.
    const atPage = ref(true)
    const Host = defineComponent({ setup: () => () => (atPage.value ? h(JiraIssuesPage) : h('p', 'elsewhere')) })
    const page = await renderLayerPage(Host, { registry, api: { [LIST]: sprintList() } })
    const here = page.router.currentRoute.value.path
    await group(page, 'sprint:7').find('[data-testid="jira-issues-group-toggle"]').trigger('click')
    await page.flush()
    expect(group(page, 'sprint:7').find('[data-testid="jira-issues-group-toggle"]').attributes('aria-expanded')).toBe('false')
    expect(rowKeys(page, 'sprint:7')).toEqual([])
    expect(rowKeys(page, 'sprint:9')).toEqual(['ABC-7'])

    await page.find('[data-testid="jira-issues-refresh"]').trigger('click')
    await page.flush()
    expect(rowKeys(page, 'sprint:7')).toEqual([])

    await page.router.push(here.replace(/jira-issues$/, 'overview'))
    atPage.value = false
    await page.flush()
    expect(page.find('[data-testid="jira-issues-list"]').exists()).toBe(false)
    await page.router.push(here)
    atPage.value = true
    await page.flush()
    expect(group(page, 'sprint:7').find('[data-testid="jira-issues-group-toggle"]').attributes('aria-expanded')).toBe('false')
    expect(rowKeys(page, 'sprint:7')).toEqual([])

    await group(page, 'sprint:7').find('[data-testid="jira-issues-group-header"]').trigger('click')
    await page.flush()
    expect(rowKeys(page, 'sprint:7')).toEqual(['ABC-1', 'ABC-3'])
    page.unmount()
  })

  it('says when the list was read and asks for a fresh read on refresh', async () => {
    let readAt = '2026-12-10T08:30:00.000Z'
    const page = await renderList(() => jiraList([jiraIssue('ABC-1')], { readAt }))
    expect(page.byTestId('jira-issues-read-at').attributes('datetime')).toBe(readAt)
    expect(page.byTestId('jira-issues-read-at').text()).toMatch(/^Read from Jira /)
    expect(listCalls(page).map(call => call.query)).toEqual([undefined])

    readAt = '2026-12-10T08:45:00.000Z'
    await page.byTestId('jira-issues-refresh').trigger('click')
    await page.flush()
    expect(listCalls(page).map(call => call.query)).toEqual([undefined, { fresh: true }])
    expect(page.byTestId('jira-issues-read-at').attributes('datetime')).toBe(readAt)
    page.unmount()
  })

  it('shows the loading state until the first read lands', async () => {
    let release: (list: JiraIssueListResponse) => void = () => {}
    let root: Element | null = null
    const Host = defineComponent({
      setup: () => () => h('div', { ref: (element: unknown) => void (root = element as Element | null) }, [h(JiraIssuesPage)]),
    })
    const rendering = renderLayerPage(Host, { registry, api: { [LIST]: () => new Promise((resolve) => { release = resolve }) } })
    await vi.waitFor(() => expect(root?.querySelector('[data-testid="jira-issues-loading"]')).toBeTruthy())
    expect(root!.querySelector('[data-testid="jira-issues-group"]')).toBeNull()
    release(sprintList())
    const page = await rendering
    expect(page.byTestId('jira-issues-loading').exists()).toBe(false)
    expect(groupTitles(page)).toHaveLength(5)
    page.unmount()
  })

  it('shows the empty state when Jira has no issues, and when every listed issue is done', async () => {
    const empty = await renderList(jiraList([]))
    expect(empty.byTestId('jira-issues-empty').text()).toContain('Jira has no open issues in ABC.')
    expect(empty.byTestId('jira-issues-group').exists()).toBe(false)
    empty.unmount()

    const done = await renderList(jiraList([jiraIssue('ABC-1', { status: { id: '1', name: 'Done', category: 'done' } })]))
    expect(done.byTestId('jira-issues-all-done').exists()).toBe(true)
    expect(done.byTestId('jira-issues-group').exists()).toBe(false)
    done.unmount()
  })

  it('says so when the connection names no Jira projects', async () => {
    const page = await renderList(jiraList([], { projectKeys: [] }))
    expect(page.byTestId('jira-issues-no-projects').exists()).toBe(true)
    expect(page.byTestId('jira-issues-empty').exists()).toBe(false)
    page.unmount()
  })

  it('shows the error with Jira’s words and tries again on request', async () => {
    let fail = true
    const page = await renderList(() => {
      if (!fail) return sprintList()
      throw Object.assign(layerApiError('jira_rate_limited', 'Jira is limiting requests from this connection.', 429), {
        data: { error: { code: 'jira_rate_limited', message: 'Jira is limiting requests from this connection.', retryAfterSeconds: 20 } },
      })
    })
    const error = page.byTestId('jira-issues-error')
    expect(error.text()).toContain('Couldn\'t read the Jira issues')
    expect(error.text()).toContain('Jira is limiting requests from this connection. Jira asked to wait 20 seconds before trying again.')
    expect(page.byTestId('jira-issues-group').exists()).toBe(false)

    fail = false
    await error.find('button').trigger('click')
    await page.flush()
    expect(page.byTestId('jira-issues-error').exists()).toBe(false)
    expect(groupTitles(page)).toHaveLength(5)
    expect(listCalls(page)).toHaveLength(2)
    page.unmount()
  })

  it('keeps the last list with the error when a re-read fails', async () => {
    let fail = false
    const page = await renderList(() => {
      if (fail) throw layerApiError('jira_unreachable', 'Jira did not answer.', 504)
      return sprintList()
    })
    fail = true
    await page.byTestId('jira-issues-refresh').trigger('click')
    await page.flush()
    expect(page.byTestId('jira-issues-reread-error').text()).toContain('Jira did not answer.')
    expect(groupTitles(page)).toHaveLength(5)

    fail = false
    await page.byTestId('jira-issues-reread-retry').trigger('click')
    await page.flush()
    expect(page.byTestId('jira-issues-reread-error').exists()).toBe(false)
    page.unmount()
  })

  it('notes when the list was cut short', async () => {
    const page = await renderList({ ...sprintList(), truncated: true })
    expect(page.byTestId('jira-issues-truncated').text()).toContain('Showing the 1000 most recently updated issues')
    expect(groupTitles(page)).toHaveLength(5)
    page.unmount()

    const whole = await renderList(sprintList())
    expect(whole.byTestId('jira-issues-truncated').exists()).toBe(false)
    whole.unmount()
  })
})
