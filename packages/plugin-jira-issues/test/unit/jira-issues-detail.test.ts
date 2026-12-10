// @vitest-environment happy-dom
import { layerApiError, layerRegistry, renderLayerPage, type LayerApi, type LayerPage, type RenderLayerPageOptions } from '@crab-shack/platform-web/test'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref, type Component } from 'vue'
import Page from '../../app/pages/p/[workspace]/jira-issues/index.vue'
import JiraIssuePage from '../../app/pages/p/[workspace]/jira-issues/[key].vue'
import JiraIssuesDetailComments from '../../app/components/DetailComments.vue'
import JiraIssuesDetailStatus from '../../app/components/DetailStatus.vue'
import { useJiraIssuesApi, type JiraIssuesApi } from '../../app/composables/useJiraIssuesApi'
import { jiraIssueViewRoute, type JiraIssueChangeResponse, type JiraIssueResponse } from '../../src/wire'
import { DONE, jiraIssue, jiraList, showingEveryone, sprintList } from './jira-issues-fixtures'
import { fullDetail, HOSTILE_IMAGE, HOSTILE_INLINE, HOSTILE_SCRIPT, jiraComment, jiraIssueDetail } from './jira-issues-detail-fixtures'

const LIST = 'GET /workspaces/acme/jira-issues'
const DETAIL = 'GET /workspaces/acme/jira-issues/ABC-1'
const registry = layerRegistry({ accessLevel: 'read', tools: ['jira-issues.read'] })
// The list's people filter starts on just me; these tests open other people's issues from it.
const JiraIssuesPage = showingEveryone(Page)

// The hostile fixtures' markup sets this if any of it ever runs.
afterEach(() => {
  expect((globalThis as { jiraIssuesPwned?: boolean }).jiraIssuesPwned).toBeUndefined()
})

function detailCalls(page: LayerPage, key = 'ABC-1') {
  return page.calls.filter(call => call.path === `/workspaces/acme/jira-issues/${key}`)
}

function field(page: LayerPage, name: string) {
  return page.byTestId(`jira-issues-detail-${name}`)
}

async function renderList(api: LayerApi, options: Omit<RenderLayerPageOptions, 'api'> = {}) {
  return renderLayerPage(JiraIssuesPage, { registry, ...options, api })
}

/**
 * Renders the issue's own page at its address. The kit's router knows only the project's catch-all route, so the test
 * adds the route Nuxt generates from the page file (`p/[workspace]/jira-issues/[key].vue`) before going there.
 */
async function renderIssuePage(key: string, api: LayerApi, options: Omit<RenderLayerPageOptions, 'api'> = {}) {
  const shown = ref(false)
  const Host = defineComponent({ setup: () => () => (shown.value ? h(JiraIssuePage as Component) : null) })
  const page = await renderLayerPage(Host, { registry, ...options, api })
  page.router.addRoute({ path: '/p/:workspace/jira-issues/:key', name: 'p-workspace-jira-issues-key', component: { render: () => null } })
  await page.router.push(jiraIssueViewRoute('p', 'acme', key))
  shown.value = true
  await page.flush()
  return page
}

function expectEveryField(page: LayerPage) {
  expect(field(page, 'key').text()).toBe('ABC-1')
  expect(field(page, 'summary').text()).toBe('Fix the login redirect')
  expect(field(page, 'type').text()).toBe('Bug')
  expect(field(page, 'status').attributes('label')).toBe('In Progress')
  expect(field(page, 'status').attributes('color')).toBe('info')
  expect(field(page, 'priority').text()).toBe('Highest')
  expect(field(page, 'assignee').text()).toBe('Alex Other')
  expect(field(page, 'reporter').text()).toBe('Jack Example')
  expect(page.findAll('[data-testid="jira-issues-detail-label"]').map(label => label.attributes('label'))).toEqual(['auth', 'regression'])
  expect(field(page, 'parent').text()).toContain('ABC-100')
  expect(field(page, 'parent').text()).toContain('Sign-in overhaul')
  expect(field(page, 'parent-link').attributes('href')).toBe(jiraIssueViewRoute('p', 'acme', 'ABC-100'))
  expect(field(page, 'sprint').text()).toMatch(/^Sprint 7\s*Active · /)
  expect(field(page, 'story-points').text()).toBe('3')
  expect(field(page, 'created').find('time').attributes('datetime')).toBe('2026-11-01T10:00:00.000Z')
  expect(field(page, 'updated').find('time').attributes('datetime')).toBe('2026-12-09T10:00:00.000Z')
  const jira = field(page, 'jira-link')
  expect(jira.attributes('href')).toBe('https://acme.atlassian.net/browse/ABC-1')
  expect(jira.attributes('target')).toBe('_blank')
  expect(jira.attributes('rel')).toBe('noopener noreferrer')
  expect(jira.text()).toBe('Open in Jira')
}

describe('Jira issue slide-over', () => {
  it('opens from a row with every field, the description, the comments and the link to Jira', async () => {
    const page = await renderList({ [LIST]: sprintList(), [DETAIL]: fullDetail() })
    expect(page.byTestId('jira-issues-slideover').attributes('data-open')).toBe('false')
    expect(page.byTestId('jira-issues-detail').exists()).toBe(false)

    await page.find('[data-issue-key="ABC-1"]').trigger('click')
    await page.flush()
    expect(page.router.currentRoute.value.query).toEqual({ issue: 'ABC-1' })
    expect(page.byTestId('jira-issues-slideover').attributes('data-open')).toBe('true')
    expect(page.byTestId('jira-issues-slideover-key').text()).toBe('ABC-1')
    expect(page.byTestId('jira-issues-slideover').attributes('title')).toBe('Fix the login redirect')
    expect(page.byTestId('jira-issues-slideover-open-page').attributes('href')).toBe(jiraIssueViewRoute('p', 'acme', 'ABC-1'))
    expectEveryField(page)
    expect(field(page, 'description').text()).toContain('Steps to reproduce')
    expect(page.findAll('[data-testid="jira-issues-detail-comment"]').map(comment => comment.attributes('data-comment-id'))).toEqual(['10010', '10011'])
    expect(field(page, 'comment-count').text()).toBe('(2)')
    expect(detailCalls(page)).toHaveLength(1)
    // The list stays under the slide-over.
    expect(page.findAll('[data-testid="jira-issues-group"]')).toHaveLength(5)
    page.unmount()
  })

  it('opens from the summary link, whose address is the issue’s own page', async () => {
    const page = await renderList({ [LIST]: sprintList(), [DETAIL]: fullDetail() })
    const summary = page.find('[data-issue-key="ABC-1"] [data-testid="jira-issues-row-summary"]')
    expect(summary.element.tagName).toBe('A')
    expect(summary.attributes('href')).toBe(jiraIssueViewRoute('p', 'acme', 'ABC-1'))

    // A modified click is the browser's (a new tab): nothing opens here.
    await summary.trigger('click', { metaKey: true })
    await page.flush()
    expect(page.router.currentRoute.value.query).toEqual({})

    await summary.trigger('click')
    await page.flush()
    expect(page.router.currentRoute.value.query).toEqual({ issue: 'ABC-1' })
    expect(field(page, 'summary').text()).toBe('Fix the login redirect')
    page.unmount()
  })

  it('renders the description and the comments from markdown with their markup inert', async () => {
    const page = await renderList({ [LIST]: sprintList(), [DETAIL]: fullDetail() }, { route: '/p/acme/jira-issues?issue=ABC-1' })
    const description = field(page, 'description-body')
    expect(description.find('strong').text()).toBe('SSO')
    expect(description.findAll('ol li')).toHaveLength(2)
    // Raw HTML arrives as the text it is, never as elements or attributes.
    expect(description.find('script').exists()).toBe(false)
    expect(description.find('img').exists()).toBe(false)
    expect(description.findAll('[onerror]')).toHaveLength(0)
    expect(description.text()).toContain(HOSTILE_SCRIPT)
    expect(description.text()).toContain(HOSTILE_IMAGE)
    // A javascript: link keeps its words and loses its address; a web link opens in a new tab.
    const links = description.findAll('a')
    expect(links.map(link => link.text())).toEqual(['the runbook'])
    expect(links[0]!.attributes()).toMatchObject({ href: 'https://example.com/runbook', target: '_blank', rel: 'noopener noreferrer' })
    expect(description.text()).toContain('not this one.')
    expect(description.html()).not.toMatch(/javascript:/i)

    const [first, second] = page.findAll('[data-testid="jira-issues-detail-comment"]')
    const firstBody = first!.find('[data-testid="jira-issues-detail-comment-body"]')
    expect(firstBody.find('b').exists()).toBe(false)
    expect(firstBody.findAll('[onmouseover]')).toHaveLength(0)
    expect(firstBody.text()).toContain(HOSTILE_INLINE)
    expect(firstBody.find('img').exists()).toBe(false)
    expect(firstBody.text()).toContain('tracker')
    expect(firstBody.html()).not.toMatch(/javascript:/i)
    expect(first!.find('[data-testid="jira-issues-detail-comment-author"]').text()).toBe('Alex Other')
    expect(first!.find('[data-testid="jira-issues-detail-comment-link"]').attributes('href')).toBe('https://acme.atlassian.net/browse/ABC-1?focusedCommentId=10010')

    const secondBody = second!.find('[data-testid="jira-issues-detail-comment-body"]')
    expect(secondBody.find('em').text()).toBe('staging')
    expect(secondBody.find('script').exists()).toBe(false)
    expect(secondBody.text()).toContain(HOSTILE_SCRIPT)
    expect(second!.find('[data-testid="jira-issues-detail-comment-author"]').text()).toBe('Unknown author')
    expect(second!.text()).toContain('(edited)')
    page.unmount()
  })

  it('reopens from the address after a reload and closes back to the list', async () => {
    const page = await renderList({ [LIST]: sprintList(), [DETAIL]: fullDetail() }, { route: '/p/acme/jira-issues?issue=ABC-1' })
    expect(page.byTestId('jira-issues-slideover').attributes('data-open')).toBe('true')
    expect(field(page, 'summary').text()).toBe('Fix the login redirect')

    await page.byTestId('jira-issues-slideover-close').trigger('click')
    await page.flush()
    expect(page.router.currentRoute.value.fullPath).toBe('/p/acme/jira-issues')
    expect(page.byTestId('jira-issues-slideover').attributes('data-open')).toBe('false')
    expect(page.byTestId('jira-issues-detail').exists()).toBe(false)
    page.unmount()
  })

  it('shows the parent in the slide-over when its link is clicked', async () => {
    const parent: JiraIssueResponse = { ...fullDetail(), issue: jiraIssueDetail('ABC-100', { summary: 'Sign-in overhaul' }), comments: [] }
    const page = await renderList({ [LIST]: sprintList(), [DETAIL]: fullDetail(), 'GET /workspaces/acme/jira-issues/ABC-100': parent }, { route: '/p/acme/jira-issues?issue=ABC-1' })
    await field(page, 'parent-link').trigger('click')
    await page.flush()
    expect(page.router.currentRoute.value.query).toEqual({ issue: 'ABC-100' })
    expect(field(page, 'summary').text()).toBe('Sign-in overhaul')
    expect(field(page, 'description').text()).toContain('No description.')
    expect(field(page, 'comments-empty').exists()).toBe(true)
    page.unmount()
  })

  it('shows plain values for an issue with nothing optional set, and notes cut-short comments', async () => {
    const bare: JiraIssueResponse = {
      issue: jiraIssueDetail('ABC-1', { priority: null, reporter: null, sprint: null }),
      reachableStatuses: [],
      comments: [jiraComment('1')],
      commentsTruncated: true,
    }
    const page = await renderList({ [LIST]: sprintList(), [DETAIL]: bare }, { route: '/p/acme/jira-issues?issue=ABC-1' })
    expect(field(page, 'assignee').text()).toBe('Unassigned')
    expect(field(page, 'reporter').text()).toBe('None')
    expect(field(page, 'priority').text()).toBe('No priority')
    expect(field(page, 'parent').text()).toBe('None')
    expect(field(page, 'sprint').text()).toBe('Backlog')
    expect(field(page, 'story-points').text()).toBe('None')
    expect(field(page, 'labels').text()).toBe('None')
    expect(field(page, 'description').text()).toContain('No description.')
    expect(field(page, 'comments-truncated').text()).toContain('Showing the latest 200 comments.')
    page.unmount()
  })

  it('shows the loading state until the issue lands', async () => {
    let release: (detail: JiraIssueResponse) => void = () => {}
    const page = await renderList({ [LIST]: sprintList(), [DETAIL]: () => new Promise((resolve) => { release = resolve }) })
    await page.find('[data-issue-key="ABC-1"]').trigger('click')
    await vi.waitFor(() => expect(field(page, 'loading').exists()).toBe(true))
    expect(field(page, 'header').exists()).toBe(false)
    release(fullDetail())
    await page.flush()
    expect(field(page, 'loading').exists()).toBe(false)
    expect(field(page, 'summary').text()).toBe('Fix the login redirect')
    page.unmount()
  })

  it('says when the issue is not to be had, with a way back to the list', async () => {
    const page = await renderList({
      [LIST]: sprintList(),
      'GET /workspaces/acme/jira-issues/ABC-99': () => { throw layerApiError('not_found', 'Jira has no issue ABC-99.', 404) },
    }, { route: '/p/acme/jira-issues?issue=ABC-99' })
    const notFound = field(page, 'not-found')
    expect(notFound.attributes('title')).toBe('Jira issue not found')
    expect(notFound.text()).toContain('Jira has no issue ABC-99 that this project can see.')
    expect(notFound.find('a').attributes('href')).toBe('/p/acme/jira-issues')
    expect(field(page, 'error').exists()).toBe(false)
    page.unmount()
  })

  it('shows the error with Jira’s words and tries again on request', async () => {
    let fail = true
    const page = await renderList({
      [LIST]: sprintList(),
      [DETAIL]: () => {
        if (!fail) return fullDetail()
        throw Object.assign(layerApiError('jira_unavailable', 'Jira answered with a server error.', 503), {
          data: { error: { code: 'jira_unavailable', message: 'Jira answered with a server error.', jiraMessage: 'Service unavailable', retryAfterSeconds: 5 } },
        })
      },
    }, { route: '/p/acme/jira-issues?issue=ABC-1' })
    const error = field(page, 'error')
    expect(error.attributes('title')).toBe('Couldn\'t read this Jira issue')
    expect(error.text()).toContain('Jira answered with a server error. Jira said: Service unavailable Jira asked to wait 5 seconds before trying again.')
    expect(field(page, 'header').exists()).toBe(false)

    fail = false
    await error.find('button').trigger('click')
    await page.flush()
    expect(field(page, 'error').exists()).toBe(false)
    expect(field(page, 'summary').text()).toBe('Fix the login redirect')
    expect(detailCalls(page)).toHaveLength(2)
    page.unmount()
  })
})

describe('Jira issue page', () => {
  it('shows the same issue at its own address', async () => {
    const page = await renderIssuePage('ABC-1', { [DETAIL]: fullDetail() })
    expect(page.gate()).toBe('ready')
    expect(page.byTestId('jira-issue-panel').exists()).toBe(true)
    expect(page.byTestId('jira-issue-back').attributes('href')).toBe('/p/acme/jira-issues')
    expectEveryField(page)
    expect(field(page, 'description-body').find('script').exists()).toBe(false)
    expect(page.findAll('[data-testid="jira-issues-detail-comment"]')).toHaveLength(2)
    expect(detailCalls(page)).toHaveLength(1)
    // The page reads the one issue, not the list.
    expect(page.calls.filter(call => call.path === '/workspaces/acme/jira-issues')).toEqual([])
    page.unmount()
  })

  it('goes to the parent’s own page when its link is clicked', async () => {
    const parent: JiraIssueResponse = { ...fullDetail(), issue: jiraIssueDetail('ABC-100', { summary: 'Sign-in overhaul' }) }
    const page = await renderIssuePage('ABC-1', { [DETAIL]: fullDetail(), 'GET /workspaces/acme/jira-issues/ABC-100': parent })
    await field(page, 'parent-link').trigger('click')
    await page.flush()
    expect(page.router.currentRoute.value.path).toBe(jiraIssueViewRoute('p', 'acme', 'ABC-100'))
    expect(field(page, 'summary').text()).toBe('Sign-in overhaul')
    page.unmount()
  })

  it('says the issue is not found, and does not ask the daemon about a malformed key', async () => {
    const missing = await renderIssuePage('ABC-99', { 'GET /workspaces/acme/jira-issues/ABC-99': () => { throw layerApiError('not_found', 'Jira has no issue ABC-99.', 404) } })
    expect(field(missing, 'not-found').text()).toContain('Jira has no issue ABC-99 that this project can see.')
    missing.unmount()

    const malformed = await renderIssuePage('not-a-key', {})
    expect(field(malformed, 'not-found').text()).toContain('“not-a-key” is not a Jira issue key.')
    expect(malformed.calls.filter(call => call.path.startsWith('/workspaces/acme/jira-issues'))).toEqual([])
    malformed.unmount()
  })

  it('shows the error state with a retry', async () => {
    const page = await renderIssuePage('ABC-1', { [DETAIL]: () => { throw layerApiError('jira_unreachable', 'Jira did not answer.', 504) } })
    expect(field(page, 'error').text()).toContain('Jira did not answer.')
    expect(field(page, 'error').find('button').text()).toBe('Try again')
    page.unmount()
  })

  it('is gated like the list: locked and silent while the plugin is not ready or the view is denied', async () => {
    const notReady = await renderIssuePage('ABC-1', {}, { registry: layerRegistry({ access: 'not-ready' }) })
    expect(notReady.gate()).toBe('not-ready')
    expect(notReady.byTestId('jira-issues-detail').exists()).toBe(false)
    expect(notReady.calls.filter(call => call.path.includes('jira-issues'))).toEqual([])
    notReady.unmount()

    const denied = await renderIssuePage('ABC-1', {}, { registry: layerRegistry({ access: 'denied' }) })
    expect(denied.gate()).toBe('not-granted')
    expect(denied.calls.filter(call => call.path.includes('jira-issues'))).toEqual([])
    denied.unmount()
  })
})

describe('the detail’s write seam', () => {
  it('takes a change into the detail and the list’s entry without another read', async () => {
    const page = await renderList({ [LIST]: () => jiraList([jiraIssue('ABC-1', { summary: 'Fix the login redirect' })]), [DETAIL]: fullDetail() }, { route: '/p/acme/jira-issues?issue=ABC-1' })
    const change: JiraIssueChangeResponse = { issue: { ...fullDetail().issue, status: DONE, assignee: null }, reachableStatuses: [] }
    const detail = page.wrapper.findComponent(JiraIssuesDetailStatus)
    detail.vm.$emit('changed', change)
    await page.flush()
    expect(field(page, 'status').attributes('label')).toBe('Done')
    expect(field(page, 'assignee').text()).toBe('Unassigned')
    expect(page.findAll('[data-testid="jira-issues-group"]')).toHaveLength(0)
    expect(page.byTestId('jira-issues-all-done').exists()).toBe(true)

    page.wrapper.findComponent(JiraIssuesDetailComments).vm.$emit('added', jiraComment('20000', { body: 'New **note**' }))
    await page.flush()
    expect(page.findAll('[data-testid="jira-issues-detail-comment"]').map(comment => comment.attributes('data-comment-id'))).toEqual(['10010', '10011', '20000'])
    expect(page.calls.filter(call => call.path.startsWith('/workspaces/acme/jira-issues'))).toHaveLength(2)
    page.unmount()
  })

  it('calls the write routes as the wire contract describes them', async () => {
    let api: JiraIssuesApi | undefined
    const Host = defineComponent({ setup: () => { api = useJiraIssuesApi(); return () => null } })
    const change: JiraIssueChangeResponse = { issue: fullDetail().issue, reachableStatuses: [] }
    const page = await renderLayerPage(Host, {
      registry,
      api: {
        'POST /workspaces/acme/jira-issues/ABC-1/status': change,
        'PUT /workspaces/acme/jira-issues/ABC-1/assignee': change,
        'POST /workspaces/acme/jira-issues/ABC-1/comments': { comment: jiraComment('3') },
      },
    })
    expect(await api!.move('acme', 'ABC-1', { statusId: '10001' })).toEqual(change)
    expect(await api!.assign('acme', 'ABC-1', { accountId: null })).toEqual(change)
    expect(await api!.addComment('acme', 'ABC-1', { body: 'Done **now**' })).toEqual({ comment: jiraComment('3') })
    expect(page.calls.filter(call => call.path.includes('ABC-1')).map(({ method, path, body }) => ({ method, path, body }))).toEqual([
      { method: 'POST', path: '/workspaces/acme/jira-issues/ABC-1/status', body: { statusId: '10001' } },
      { method: 'PUT', path: '/workspaces/acme/jira-issues/ABC-1/assignee', body: { accountId: null } },
      { method: 'POST', path: '/workspaces/acme/jira-issues/ABC-1/comments', body: { body: 'Done **now**' } },
    ])
    page.unmount()
  })
})
