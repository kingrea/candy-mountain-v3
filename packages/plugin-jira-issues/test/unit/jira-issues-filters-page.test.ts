// @vitest-environment happy-dom
import { layerRegistry, renderLayerPage, type LayerApi, type LayerPage } from '@crab-shack/platform-web/test'
import { describe, expect, it } from 'vitest'
import { defineComponent, h, ref, type Ref } from 'vue'
import JiraIssuesPage from '../../app/pages/p/[workspace]/jira-issues/index.vue'
import { jiraIssuesFiltersStateKey } from '../../app/composables/useJiraIssuesFilters'
import { jiraIssuesGroupByStateKey } from '../../app/composables/useJiraIssuesGrouping'
import { useJiraIssuesRememberedCookie } from '../../app/composables/useJiraIssuesRemembered'
import { JIRA_ISSUES_UNASSIGNED } from '../../app/utils/jira-issues-filters'
import type { JiraIssueListResponse } from '../../src/wire'
import { ALEX, DONE, IN_PROGRESS, jiraIssue, jiraList, ME, sprintList } from './jira-issues-fixtures'

const LIST = 'GET /workspaces/acme/jira-issues'
const registry = layerRegistry({ accessLevel: 'read', tools: ['jira-issues.read'] })

// sprintList(): ABC-3 is mine, ABC-1 Alex's, ABC-9, ABC-4, ABC-7 and ABC-6 unassigned and open, ABC-2 and ABC-5 done.
const OPEN = ['ABC-1', 'ABC-3', 'ABC-4', 'ABC-6', 'ABC-7', 'ABC-9']
const UNASSIGNED_OPEN = ['ABC-4', 'ABC-6', 'ABC-7', 'ABC-9']

/** A Kanban project's list: no issue is in a sprint. */
function kanbanList(): JiraIssueListResponse {
  return jiraList([
    jiraIssue('ABC-31', { assignee: ME }),
    jiraIssue('ABC-30', { status: IN_PROGRESS, assignee: ME }),
  ])
}

/** The rows shown, in key order. */
function shown(page: LayerPage): string[] {
  return page.findAll('[data-testid="jira-issues-row"]').map(row => row.attributes('data-issue-key')!).sort()
}

function counts(page: LayerPage, groupKey: string): string {
  return page.find(`[data-testid="jira-issues-group"][data-group-key="${groupKey}"] [data-testid="jira-issues-group-counts"]`).text()
}

function peopleLabel(page: LayerPage): string | undefined {
  return page.byTestId('jira-issues-people').attributes('label')
}

function person(page: LayerPage, value: string) {
  return page.find(`[data-testid="jira-issues-person"][data-person="${value}"]`)
}

function checkedPeople(page: LayerPage): string[] {
  return page.findAll('[data-testid="jira-issues-person"]')
    .filter(box => (box.element as HTMLInputElement).checked)
    .map(box => box.attributes('data-person')!)
}

async function choosePerson(page: LayerPage, value: string, chosen: boolean) {
  await person(page, value).setValue(chosen)
  await page.flush()
}

async function search(page: LayerPage, text: string) {
  await page.byTestId('jira-issues-search').setValue(text)
  await page.flush()
}

async function click(page: LayerPage, testId: string) {
  await page.byTestId(testId).trigger('click')
  await page.flush()
}

function shownGrouping(page: LayerPage): string | undefined {
  return page.find('[data-testid="jira-issues-group-by-select"] option[selected]').attributes('value')
}

/** The browser's cookies for one project: all that a reload of the tab carries over, the page's own state starting afresh. */
type CookieJar = Record<string, unknown>

const REMEMBERED = [jiraIssuesFiltersStateKey('acme'), jiraIssuesGroupByStateKey('acme')]

/**
 * Loads the page as a browser tab does, with the cookies in `jar`. `keep()` puts back in `jar` what the page left in
 * them, through JSON as a real cookie goes, so the next load reads that, as a reload would.
 */
async function load(jar: CookieJar, api: LayerApi = { [LIST]: sprintList() }) {
  let cookies: Ref<unknown>[] = []
  const Tab = defineComponent({
    setup() {
      cookies = REMEMBERED.map((key) => {
        const cookie = useJiraIssuesRememberedCookie(key)
        if (key in jar) cookie.value = jar[key]
        return cookie
      })
      return () => h(JiraIssuesPage)
    },
  })
  const page = await renderLayerPage(Tab, { registry, api })
  function keep() {
    REMEMBERED.forEach((key, index) => {
      const value = cookies[index]!.value
      if (value === null || value === undefined) Reflect.deleteProperty(jar, key)
      else jar[key] = JSON.parse(JSON.stringify(value))
    })
  }
  return { page, keep }
}

describe('Jira list filters', () => {
  it('starts filtered to me, with every group still counting all of its issues', async () => {
    const page = await renderLayerPage(JiraIssuesPage, { registry, api: { [LIST]: sprintList() } })
    expect(shown(page)).toEqual(['ABC-3'])
    expect(peopleLabel(page)).toBe('Me')
    expect(checkedPeople(page)).toEqual([ME.accountId])
    expect(page.findAll('[data-testid="jira-issues-person"]').map(box => box.attributes('label'))).toEqual(['Jack Example (me)', 'Unassigned', 'Alex Other'])
    expect(counts(page, 'sprint:7')).toBe('2 open / 3 total')
    expect((page.byTestId('jira-issues-show-done').element as HTMLInputElement).checked).toBe(false)
    page.unmount()
  })

  it('shows exactly the chosen people’s issues and the unassigned ones', async () => {
    const page = await renderLayerPage(JiraIssuesPage, { registry, api: { [LIST]: sprintList() } })
    await choosePerson(page, JIRA_ISSUES_UNASSIGNED, true)
    expect(peopleLabel(page)).toBe('Me, Unassigned')
    expect(shown(page)).toEqual(['ABC-3', ...UNASSIGNED_OPEN])

    await choosePerson(page, ME.accountId, false)
    await choosePerson(page, ALEX.accountId, true)
    expect(checkedPeople(page)).toEqual([JIRA_ISSUES_UNASSIGNED, ALEX.accountId])
    expect(shown(page)).toEqual(['ABC-1', ...UNASSIGNED_OPEN])

    await click(page, 'jira-issues-people-me')
    expect(shown(page)).toEqual(['ABC-3'])
    page.unmount()
  })

  it('shows everyone when the people filter is cleared', async () => {
    const page = await renderLayerPage(JiraIssuesPage, { registry, api: { [LIST]: sprintList() } })
    await click(page, 'jira-issues-people-everyone')
    expect(peopleLabel(page)).toBe('Everyone')
    expect(checkedPeople(page)).toEqual([])
    expect(shown(page)).toEqual(OPEN)

    // Taking out the last one chosen is clearing it too.
    await click(page, 'jira-issues-people-me')
    await choosePerson(page, ME.accountId, false)
    expect(peopleLabel(page)).toBe('Everyone')
    expect(shown(page)).toEqual(OPEN)
    page.unmount()
  })

  it('searches the key and the summary', async () => {
    const page = await renderLayerPage(JiraIssuesPage, { registry, api: { [LIST]: sprintList() } })
    await click(page, 'jira-issues-people-everyone')
    await search(page, 'abc-9')
    expect(shown(page)).toEqual(['ABC-9'])
    await search(page, 'LOGIN')
    expect(shown(page)).toEqual(['ABC-1'])
    await search(page, 'redirect fix')
    expect(shown(page)).toEqual(['ABC-1'])
    await search(page, 'Summary of')
    expect(shown(page)).toEqual(['ABC-3', 'ABC-6', 'ABC-7'])
    expect(counts(page, 'sprint:7')).toBe('2 open / 3 total')

    await search(page, '')
    expect(shown(page)).toEqual(OPEN)
    page.unmount()
  })

  it('reveals done issues with Show done', async () => {
    const page = await renderLayerPage(JiraIssuesPage, { registry, api: { [LIST]: sprintList() } })
    await click(page, 'jira-issues-people-everyone')
    expect(shown(page)).not.toContain('ABC-2')
    await page.byTestId('jira-issues-show-done').setValue(true)
    await page.flush()
    expect(shown(page)).toEqual([...OPEN, 'ABC-2', 'ABC-5'].sort())
    expect(counts(page, 'sprint:7')).toBe('2 open / 3 total')
    page.unmount()

    // When every listed issue is done, that is what the list says, with Show done at hand.
    const allDone = await renderLayerPage(JiraIssuesPage, { registry, api: { [LIST]: jiraList([jiraIssue('ABC-5', { status: DONE, assignee: ME })]) } })
    expect(allDone.byTestId('jira-issues-all-done').exists()).toBe(true)
    await allDone.byTestId('jira-issues-all-done').find('button').trigger('click')
    await allDone.flush()
    expect(allDone.byTestId('jira-issues-all-done').exists()).toBe(false)
    expect(shown(allDone)).toEqual(['ABC-5'])
    allDone.unmount()
  })

  it('says when nothing matches and clears the filters on request', async () => {
    const page = await renderLayerPage(JiraIssuesPage, { registry, api: { [LIST]: sprintList() } })
    // ABC-9 is not mine.
    await search(page, 'export')
    expect(shown(page)).toEqual([])
    const noMatch = page.byTestId('jira-issues-no-match')
    expect(noMatch.text()).toContain('No issues match')
    expect(page.byTestId('jira-issues-all-done').exists()).toBe(false)

    await noMatch.find('button').trigger('click')
    await page.flush()
    expect(page.byTestId('jira-issues-no-match').exists()).toBe(false)
    expect((page.byTestId('jira-issues-search').element as HTMLInputElement).value).toBe('')
    expect(peopleLabel(page)).toBe('Everyone')
    expect(shown(page)).toEqual(OPEN)
    page.unmount()
  })

  it('keeps the choices through a trip elsewhere in the project', async () => {
    const atPage = ref(true)
    const Host = defineComponent({ setup: () => () => (atPage.value ? h(JiraIssuesPage) : h('p', 'elsewhere')) })
    const page = await renderLayerPage(Host, { registry, api: { [LIST]: sprintList() } })
    await choosePerson(page, JIRA_ISSUES_UNASSIGNED, true)
    await search(page, 'Summary')
    atPage.value = false
    await page.flush()
    atPage.value = true
    await page.flush()
    expect(peopleLabel(page)).toBe('Me, Unassigned')
    expect((page.byTestId('jira-issues-search').element as HTMLInputElement).value).toBe('Summary')
    expect(shown(page)).toEqual(['ABC-3', 'ABC-6', 'ABC-7'])
    page.unmount()
  })

  it('keeps the search, the people, Show done and the grouping through a reload', async () => {
    const jar: CookieJar = {}
    const first = await load(jar)
    await choosePerson(first.page, ME.accountId, false)
    await choosePerson(first.page, JIRA_ISSUES_UNASSIGNED, true)
    await search(first.page, 'summary')
    await first.page.byTestId('jira-issues-show-done').setValue(true)
    await first.page.find('[data-testid="jira-issues-group-by-select"]').setValue('status')
    await first.page.flush()
    expect(shown(first.page)).toEqual(['ABC-5', 'ABC-6', 'ABC-7'])
    first.keep()
    first.page.unmount()
    expect(jar).toEqual({
      'jira-issues:filters:acme': { search: 'summary', people: [JIRA_ISSUES_UNASSIGNED], showDone: true },
      'jira-issues:group-by:acme': 'status',
    })

    const reloaded = await load(jar)
    expect(peopleLabel(reloaded.page)).toBe('Unassigned')
    expect((reloaded.page.byTestId('jira-issues-search').element as HTMLInputElement).value).toBe('summary')
    expect((reloaded.page.byTestId('jira-issues-show-done').element as HTMLInputElement).checked).toBe(true)
    expect(shownGrouping(reloaded.page)).toBe('status')
    expect(shown(reloaded.page)).toEqual(['ABC-5', 'ABC-6', 'ABC-7'])
    reloaded.page.unmount()
  })

  it('remembers everyone as a choice, and keeps nothing until something is chosen', async () => {
    const jar: CookieJar = {}
    const untouched = await load(jar)
    untouched.keep()
    untouched.page.unmount()
    expect(jar).toEqual({})

    const first = await load(jar)
    await click(first.page, 'jira-issues-people-everyone')
    first.keep()
    first.page.unmount()

    const reloaded = await load(jar)
    expect(peopleLabel(reloaded.page)).toBe('Everyone')
    expect(shown(reloaded.page)).toEqual(OPEN)
    // Back to just me is back to the start, which needs no cookie.
    await click(reloaded.page, 'jira-issues-people-me')
    reloaded.keep()
    reloaded.page.unmount()
    expect(jar).toEqual({})
  })

  it('starts a project without sprints on Status after a reload until a grouping is chosen', async () => {
    const jar: CookieJar = { 'jira-issues:group-by:acme': 'nonsense' }
    const first = await load(jar, { [LIST]: kanbanList() })
    expect(shownGrouping(first.page)).toBe('status')
    first.keep()
    first.page.unmount()

    const reloaded = await load(jar, { [LIST]: kanbanList() })
    expect(shownGrouping(reloaded.page)).toBe('status')
    await reloaded.page.find('[data-testid="jira-issues-group-by-select"]').setValue('assignee')
    await reloaded.page.flush()
    reloaded.keep()
    reloaded.page.unmount()

    const again = await load(jar, { [LIST]: kanbanList() })
    expect(shownGrouping(again.page)).toBe('assignee')
    again.page.unmount()
  })
})
