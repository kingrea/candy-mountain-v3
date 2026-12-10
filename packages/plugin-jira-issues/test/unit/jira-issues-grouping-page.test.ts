// @vitest-environment happy-dom
import { layerRegistry, renderLayerPage, type LayerPage } from '@crab-shack/platform-web/test'
import { describe, expect, it } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import Page from '../../app/pages/p/[workspace]/jira-issues/index.vue'
import { JIRA_ISSUES_BACKLOG_GROUP_KEY } from '../../app/utils/jira-issues-groups'
import type { JiraIssueListResponse, JiraIssueParent } from '../../src/wire'
import { ALEX, DONE, IN_PROGRESS, jiraIssue, jiraList, ME, showingEveryone, sprintList } from './jira-issues-fixtures'

// Written when every open issue showed: the people filter, which starts on just me, is set to everyone.
const JiraIssuesPage = showingEveryone(Page)

const LIST = 'GET /workspaces/acme/jira-issues'
const registry = layerRegistry({ accessLevel: 'read', tools: ['jira-issues.read'] })

const CHECKOUT: JiraIssueParent = {
  key: 'ABC-20',
  summary: 'Checkout',
  type: { id: '10000', name: 'Epic', iconUrl: null, subtask: false, hierarchyLevel: 1 },
}

/** A Kanban project's list: no issue is in a sprint. */
function kanbanList(): JiraIssueListResponse {
  return jiraList([
    jiraIssue('ABC-31', { parent: CHECKOUT, assignee: ME }),
    jiraIssue('ABC-30', { status: IN_PROGRESS, assignee: ALEX }),
    jiraIssue('ABC-32', { parent: CHECKOUT, status: DONE }),
    jiraIssue('ABC-33'),
  ])
}

function groupKeys(page: LayerPage): string[] {
  return page.findAll('[data-testid="jira-issues-group"]').map(group => group.attributes('data-group-key')!)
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

function counts(page: LayerPage, groupKey: string): string {
  return group(page, groupKey).find('[data-testid="jira-issues-group-counts"]').text()
}

function select(page: LayerPage) {
  return page.find('[data-testid="jira-issues-group-by-select"]')
}

/** The grouping the control shows as chosen (the stub marks it on its option). */
function shownGrouping(page: LayerPage): string | undefined {
  return select(page).find('option[selected]').attributes('value')
}

async function groupBy(page: LayerPage, value: string) {
  await select(page).setValue(value)
  await page.flush()
}

describe('Jira list grouping', () => {
  it('offers Sprint, Epic, Status and Assignee and starts on Sprint when issues are in sprints', async () => {
    const page = await renderLayerPage(JiraIssuesPage, { registry, api: { [LIST]: sprintList() } })
    expect(page.byTestId('jira-issues-group-by').text()).toContain('Group by')
    expect(select(page).findAll('option').map(option => option.text())).toEqual(['Sprint', 'Epic', 'Status', 'Assignee'])
    expect(shownGrouping(page)).toBe('sprint')
    expect(groupKeys(page)[0]).toBe('sprint:7')
    page.unmount()
  })

  it('starts on Status when no listed issue is in any sprint', async () => {
    const page = await renderLayerPage(JiraIssuesPage, { registry, api: { [LIST]: kanbanList() } })
    expect(shownGrouping(page)).toBe('status')
    expect(groupTitles(page)).toEqual(['To Do', 'In Progress'])
    expect(groupKeys(page)).toEqual(['status:10000', 'status:3'])
    expect(rowKeys(page, 'status:10000')).toEqual(['ABC-31', 'ABC-33'])
    expect(page.find('[data-testid="jira-issues-group-detail"]').text()).toBe('To do')
    expect(group(page, JIRA_ISSUES_BACKLOG_GROUP_KEY).exists()).toBe(false)

    // Sprint stays one choice away, and shows the one Backlog group.
    await groupBy(page, 'sprint')
    expect(groupKeys(page)).toEqual([JIRA_ISSUES_BACKLOG_GROUP_KEY])
    page.unmount()
  })

  it('groups by epic with No epic last, counting done issues in each total', async () => {
    const page = await renderLayerPage(JiraIssuesPage, { registry, api: { [LIST]: kanbanList() } })
    await groupBy(page, 'epic')
    expect(groupTitles(page)).toEqual(['Checkout', 'No epic'])
    expect(group(page, 'epic:ABC-20').find('[data-testid="jira-issues-group-detail"]').text()).toBe('ABC-20')
    expect(rowKeys(page, 'epic:ABC-20')).toEqual(['ABC-31'])
    expect(counts(page, 'epic:ABC-20')).toBe('1 open / 2 total')
    expect(rowKeys(page, 'epic:none')).toEqual(['ABC-30', 'ABC-33'])
    page.unmount()
  })

  it('groups by assignee with Unassigned last', async () => {
    const page = await renderLayerPage(JiraIssuesPage, { registry, api: { [LIST]: sprintList() } })
    await groupBy(page, 'assignee')
    expect(groupTitles(page)).toEqual(['Alex Other', 'Jack Example', 'Unassigned'])
    expect(rowKeys(page, 'assignee:none')).toEqual(['ABC-9', 'ABC-4', 'ABC-7', 'ABC-6'])
    expect(counts(page, 'assignee:none')).toBe('4 open / 6 total')
    expect(page.find('[data-issue-key="ABC-2"]').exists()).toBe(false)
    page.unmount()
  })

  it('keeps the choice and each grouping’s collapsed groups through a re-read and a trip elsewhere in the project', async () => {
    const atPage = ref(true)
    const Host = defineComponent({ setup: () => () => (atPage.value ? h(JiraIssuesPage) : h('p', 'elsewhere')) })
    const page = await renderLayerPage(Host, { registry, api: { [LIST]: sprintList() } })
    const here = page.router.currentRoute.value.path

    await group(page, 'sprint:7').find('[data-testid="jira-issues-group-toggle"]').trigger('click')
    await groupBy(page, 'status')
    expect(groupKeys(page)).toEqual(['status:10000', 'status:3'])
    await group(page, 'status:3').find('[data-testid="jira-issues-group-toggle"]').trigger('click')
    await page.flush()
    expect(rowKeys(page, 'status:3')).toEqual([])
    expect(rowKeys(page, 'status:10000')).toEqual(['ABC-9', 'ABC-4', 'ABC-7', 'ABC-3', 'ABC-6'])

    await page.byTestId('jira-issues-refresh').trigger('click')
    await page.flush()
    expect(shownGrouping(page)).toBe('status')

    await page.router.push(here.replace(/jira-issues$/, 'overview'))
    atPage.value = false
    await page.flush()
    expect(page.find('[data-testid="jira-issues-list"]').exists()).toBe(false)
    await page.router.push(here)
    atPage.value = true
    await page.flush()
    expect(shownGrouping(page)).toBe('status')
    expect(groupKeys(page)).toEqual(['status:10000', 'status:3'])
    expect(rowKeys(page, 'status:3')).toEqual([])

    // Back on Sprint, the sprint collapsed before is still collapsed.
    await groupBy(page, 'sprint')
    expect(group(page, 'sprint:7').find('[data-testid="jira-issues-group-toggle"]').attributes('aria-expanded')).toBe('false')
    page.unmount()
  })

  it('keeps a chosen grouping when the list changes under it', async () => {
    let list = kanbanList()
    const page = await renderLayerPage(JiraIssuesPage, { registry, api: { [LIST]: () => list } })
    await groupBy(page, 'assignee')
    list = sprintList()
    await page.byTestId('jira-issues-refresh').trigger('click')
    await page.flush()
    expect(shownGrouping(page)).toBe('assignee')
    expect(groupTitles(page)).toEqual(['Alex Other', 'Jack Example', 'Unassigned'])
    page.unmount()
  })
})
