// @vitest-environment happy-dom
import type { DropdownMenuItem } from '@nuxt/ui'
import { layerRegistry, renderLayerPage, type LayerApi, type LayerPage, type RenderLayerPageOptions } from '@crab-shack/platform-web/test'
import { describe, expect, it } from 'vitest'
import { defineComponent, h, ref, type Component } from 'vue'
import Page from '../../app/pages/p/[workspace]/jira-issues/index.vue'
import JiraIssuePage from '../../app/pages/p/[workspace]/jira-issues/[key].vue'
import { jiraIssueViewRoute, type JiraIssueChangeResponse } from '../../src/wire'
import { ALEX, DONE, IN_PROGRESS, ME, showingEveryone, TO_DO } from './jira-issues-fixtures'
import { fullDetail } from './jira-issues-detail-fixtures'
import { changeAnswer, changeList, writeFailure } from './jira-issues-change-fixtures'
import { JIRA_ISSUES_UNASSIGN_VALUE } from '../../app/utils/jira-issues-change'

const LIST = 'GET /workspaces/acme/jira-issues'
const DETAIL = 'GET /workspaces/acme/jira-issues/ABC-1'
const MOVE = 'POST /workspaces/acme/jira-issues/ABC-1/status'
const ASSIGN = 'PUT /workspaces/acme/jira-issues/ABC-1/assignee'
const WRITER = layerRegistry({ accessLevel: 'write', tools: ['jira-issues.read', 'jira-issues.write', 'jira-issues.comment'] })
const READER = layerRegistry({ accessLevel: 'read', tools: ['jira-issues.read'] })

// The list starts on just 'me'; these tests watch ABC-1's row whoever it is assigned to.
const JiraIssuesPage = showingEveryone(Page)

async function renderSlideover(api: LayerApi, options: Omit<RenderLayerPageOptions, 'api'> = {}) {
  return renderLayerPage(JiraIssuesPage, { registry: WRITER, route: '/p/acme/jira-issues?issue=ABC-1', ...options, api })
}

/** The issue's own page; the kit's router gets the route Nuxt generates from `[key].vue` added by hand. */
async function renderIssuePage(api: LayerApi, options: Omit<RenderLayerPageOptions, 'api'> = {}) {
  const shown = ref(false)
  const Host = defineComponent({ setup: () => () => (shown.value ? h(JiraIssuePage as Component) : null) })
  const page = await renderLayerPage(Host, { registry: WRITER, ...options, api })
  page.router.addRoute({ path: '/p/:workspace/jira-issues/:key', name: 'p-workspace-jira-issues-key', component: { render: () => null } })
  await page.router.push(jiraIssueViewRoute('p', 'acme', 'ABC-1'))
  shown.value = true
  await page.flush()
  return page
}

function field(page: LayerPage, name: string) {
  return page.byTestId(`jira-issues-detail-${name}`)
}

function row(page: LayerPage, part: 'status' | 'assignee') {
  return page.find(`[data-testid="jira-issues-row"][data-issue-key="ABC-1"] [data-testid="jira-issues-row-${part}"]`)
}

function writes(page: LayerPage) {
  return page.calls.filter(call => call.method !== 'GET').map(({ method, path, body }) => ({ method, path, body }))
}

function reads(page: LayerPage, path: string) {
  return page.calls.filter(call => call.method === 'GET' && call.path === path)
}

function statusMenu(page: LayerPage) {
  const menu = page.wrapper.findAllComponents({ name: 'UDropdownMenu' }).find(candidate => candidate.attributes('data-testid') === 'jira-issues-detail-status-menu')
  if (!menu) throw new Error('no status menu')
  return menu
}

/** The statuses the status menu offers, by name (its "Move to" heading left out). */
function offered(page: LayerPage): string[] {
  const items = statusMenu(page).vm.$attrs.items as DropdownMenuItem[][]
  return items.flat().filter(item => item.type !== 'label').map(item => String(item.label))
}

async function moveTo(page: LayerPage, name: string) {
  const item = (statusMenu(page).vm.$attrs.items as DropdownMenuItem[][]).flat().find(candidate => candidate.label === name)
  if (!item?.onSelect) throw new Error(`the status menu offers no ${name}`)
  item.onSelect(new Event('select'))
  await page.flush()
}

function picker(page: LayerPage) {
  const select = page.wrapper.findAllComponents({ name: 'USelectMenu' }).find(candidate => candidate.attributes('data-testid') === 'jira-issues-detail-assignee-picker')
  if (!select) throw new Error('no assignee picker')
  return select
}

/** The account id the picker shows (undefined: its "Unassigned" placeholder); the kit's stub keeps the prop as written. */
function pickerValue(page: LayerPage) {
  const attrs = picker(page).vm.$attrs
  return attrs['model-value'] ?? attrs.modelValue
}

function pickerOptions(page: LayerPage) {
  return field(page, 'assignee-picker').findAll('option').map(option => ({ value: option.attributes('value'), label: option.text() }))
}

async function pick(page: LayerPage, value: string) {
  await field(page, 'assignee-picker').setValue(value)
  await page.flush()
}

describe('changing a Jira issue’s status from its detail', () => {
  it('offers only the statuses the issue can reach, and shows the new one in the detail and the list', async () => {
    const page = await renderSlideover({
      [LIST]: changeList(),
      [DETAIL]: fullDetail(),
      [MOVE]: changeAnswer({ status: TO_DO }, [IN_PROGRESS, DONE]),
    })
    expect(field(page, 'status').attributes('label')).toBe('In Progress')
    expect(row(page, 'status').attributes('label')).toBe('In Progress')
    // The detail's reachableStatuses (To Do, Done), never the status the issue is in.
    expect(offered(page)).toEqual(['To Do', 'Done'])

    await moveTo(page, 'To Do')
    expect(writes(page)).toEqual([{ method: 'POST', path: '/workspaces/acme/jira-issues/ABC-1/status', body: { statusId: TO_DO.id } }])
    expect(field(page, 'status').attributes('label')).toBe('To Do')
    expect(field(page, 'status').attributes('color')).toBe('neutral')
    expect(row(page, 'status').attributes('label')).toBe('To Do')
    // From there the answer's reachable statuses are offered, and nothing was read again.
    expect(offered(page)).toEqual(['In Progress', 'Done'])
    expect(field(page, 'status-error').exists()).toBe(false)
    expect(reads(page, '/workspaces/acme/jira-issues/ABC-1')).toHaveLength(1)
    expect(reads(page, '/workspaces/acme/jira-issues')).toHaveLength(1)
    page.unmount()
  })

  it('keeps showing the old status while the move is in flight', async () => {
    let release: (answer: JiraIssueChangeResponse) => void = () => {}
    const page = await renderSlideover({
      [LIST]: changeList(),
      [DETAIL]: fullDetail(),
      [MOVE]: () => new Promise((resolve) => { release = resolve }),
    })
    const item = (statusMenu(page).vm.$attrs.items as DropdownMenuItem[][]).flat().find(candidate => candidate.label === 'Done')
    item!.onSelect!(new Event('select'))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(field(page, 'status').attributes('label')).toBe('In Progress')
    expect(field(page, 'status').attributes('aria-busy')).toBe('true')
    expect(field(page, 'status').attributes('disabled')).toBeDefined()

    release(changeAnswer({ status: DONE }, [TO_DO]))
    await page.flush()
    expect(field(page, 'status').attributes('label')).toBe('Done')
    expect(field(page, 'status').attributes('aria-busy')).toBeUndefined()
    page.unmount()
  })

  it('shows Jira’s reason for a refused move and keeps the old status in the detail and the list', async () => {
    const page = await renderSlideover({
      [LIST]: changeList(),
      [DETAIL]: fullDetail(),
      [MOVE]: () => {
        throw writeFailure(422, { code: 'jira_refused', message: 'Jira refused to move ABC-1.', jiraMessage: 'Resolution is required.' })
      },
    })
    await moveTo(page, 'Done')
    const error = field(page, 'status-error')
    expect(error.attributes('title')).toBe('Couldn\'t move ABC-1 to Done')
    expect(error.attributes('description')).toBe('Jira refused to move ABC-1. Jira said: Resolution is required.')
    expect(field(page, 'status').attributes('label')).toBe('In Progress')
    expect(row(page, 'status').attributes('label')).toBe('In Progress')
    expect(offered(page)).toEqual(['To Do', 'Done'])
    page.unmount()
  })

  it('re-reads the detail after a status_unreachable refusal and keeps the reason visible', async () => {
    const detail = fullDetail()
    const review = { ...IN_PROGRESS, id: '10002', name: 'Review' }
    let current = detail
    let fail = true
    const page = await renderSlideover({
      [LIST]: changeList(),
      [DETAIL]: () => current,
      [MOVE]: () => {
        if (!fail) return changeAnswer({ status: TO_DO }, [IN_PROGRESS, DONE])
        current = { ...detail, ...changeAnswer({ status: review, assignee: ME }, [TO_DO, IN_PROGRESS]) }
        throw writeFailure(409, { code: 'status_unreachable', message: 'ABC-1 cannot move to Done (10001) from Review. It can move to To Do (10000).', reachableStatuses: [TO_DO] })
      },
    })
    await moveTo(page, 'Done')
    expect(reads(page, '/workspaces/acme/jira-issues/ABC-1')).toHaveLength(2)
    expect(field(page, 'status-error').attributes('title')).toBe("Couldn't move ABC-1 to Done")
    expect(field(page, 'status-error').attributes('description')).toContain('It can move to To Do (10000).')
    expect(field(page, 'status').attributes('label')).toBe('Review')
    expect(pickerValue(page)).toBe(ME.accountId)
    expect(offered(page)).toEqual(['To Do', 'In Progress'])

    // The next move clears the alert and updates the list along with the detail.
    fail = false
    await moveTo(page, 'To Do')
    expect(field(page, 'status-error').exists()).toBe(false)
    expect(field(page, 'status').attributes('label')).toBe('To Do')
    expect(row(page, 'status').attributes('label')).toBe('To Do')
    expect(offered(page)).toEqual(['In Progress', 'Done'])
    page.unmount()
  })

  it('keeps the refusal reason visible if Jira cannot re-read the issue', async () => {
    let refused = false
    const page = await renderSlideover({
      [LIST]: changeList(),
      [DETAIL]: () => {
        if (refused) throw writeFailure(504, { code: 'jira_unreachable', message: 'Jira did not answer.' })
        return fullDetail()
      },
      [MOVE]: () => {
        refused = true
        throw writeFailure(409, { code: 'status_unreachable', message: 'ABC-1 cannot move to Done from Review.', reachableStatuses: [] })
      },
    })
    await moveTo(page, 'Done')
    const error = field(page, 'error')
    expect(error.attributes('description')).toContain('Jira did not answer.')
    expect(error.attributes('description')).toContain('ABC-1 cannot move to Done from Review.')
    page.unmount()
  })

  it('says why when the gate refuses the move, telling not_ready from status_unreachable by its code', async () => {
    const page = await renderSlideover({
      [LIST]: changeList(),
      [DETAIL]: fullDetail(),
      [MOVE]: () => {
        throw writeFailure(409, { code: 'not_ready', message: 'Jira is not ready in this project: its connection failed its last check.' })
      },
    })
    await moveTo(page, 'Done')
    expect(field(page, 'status-error').attributes('description')).toBe('Jira is not ready in this project: its connection failed its last check.')
    expect(field(page, 'status').attributes('label')).toBe('In Progress')
    expect(offered(page)).toEqual(['To Do', 'Done'])
    expect(reads(page, '/workspaces/acme/jira-issues/ABC-1')).toHaveLength(1)
    page.unmount()
  })

  it('cannot be opened when Jira’s workflow offers no other status', async () => {
    const page = await renderSlideover({ [LIST]: changeList(), [DETAIL]: { ...fullDetail(), reachableStatuses: [] } })
    expect(offered(page)).toEqual([])
    expect(field(page, 'status').attributes('disabled')).toBeDefined()
    expect(field(page, 'status').attributes('label')).toBe('In Progress')
    page.unmount()
  })
})

describe('changing a Jira issue’s assignee from its detail', () => {
  it('assigns to me, to someone else and unassigns, each shown in the detail and the list', async () => {
    let answer = changeAnswer({ assignee: ME })
    const page = await renderSlideover({ [LIST]: changeList(), [DETAIL]: fullDetail(), [ASSIGN]: () => answer })
    expect(pickerValue(page)).toBe(ALEX.accountId)
    expect(row(page, 'assignee').text()).toBe('Alex Other')
    // The list's people, me marked, and Unassign while someone is assigned.
    expect(pickerOptions(page)).toEqual([
      { value: ALEX.accountId, label: 'Alex Other' },
      { value: ME.accountId, label: 'Jack Example (me)' },
      { value: JIRA_ISSUES_UNASSIGN_VALUE, label: 'Unassign' },
    ])

    await field(page, 'assign-me').trigger('click')
    await page.flush()
    expect(field(page, 'assignee').attributes('data-account-id')).toBe(ME.accountId)
    expect(pickerValue(page)).toBe(ME.accountId)
    expect(row(page, 'assignee').text()).toBe('Jack Example')
    // Already mine: no Assign to me.
    expect(field(page, 'assign-me').exists()).toBe(false)

    answer = changeAnswer({ assignee: ALEX })
    await pick(page, ALEX.accountId)
    expect(pickerValue(page)).toBe(ALEX.accountId)
    expect(row(page, 'assignee').text()).toBe('Alex Other')
    expect(field(page, 'assign-me').exists()).toBe(true)

    answer = changeAnswer({ assignee: null })
    await pick(page, JIRA_ISSUES_UNASSIGN_VALUE)
    expect(field(page, 'assignee').attributes('data-account-id')).toBe('')
    expect(pickerValue(page)).toBeUndefined()
    expect(field(page, 'assignee-picker').attributes('placeholder')).toBe('Unassigned')
    expect(row(page, 'assignee').text()).toBe('Unassigned')
    expect(pickerOptions(page).map(option => option.label)).toEqual(['Alex Other', 'Jack Example (me)'])

    expect(writes(page)).toEqual([
      { method: 'PUT', path: '/workspaces/acme/jira-issues/ABC-1/assignee', body: { accountId: ME.accountId } },
      { method: 'PUT', path: '/workspaces/acme/jira-issues/ABC-1/assignee', body: { accountId: ALEX.accountId } },
      { method: 'PUT', path: '/workspaces/acme/jira-issues/ABC-1/assignee', body: { accountId: null } },
    ])
    expect(reads(page, '/workspaces/acme/jira-issues/ABC-1')).toHaveLength(1)
    expect(reads(page, '/workspaces/acme/jira-issues')).toHaveLength(1)
    page.unmount()
  })

  it('compares me by account id, not by name', async () => {
    const twin = { ...ME, accountId: 'acc-other-jack' }
    const page = await renderSlideover({
      [LIST]: changeList({ people: [ALEX, twin, ME] }),
      [DETAIL]: { ...fullDetail(), issue: { ...fullDetail().issue, assignee: twin } },
    })
    expect(field(page, 'assign-me').exists()).toBe(true)
    expect(pickerOptions(page).map(option => option.label)).toEqual(['Alex Other', 'Jack Example', 'Jack Example (me)', 'Unassign'])
    page.unmount()
  })

  it('shows Jira’s reason for a refused assignment and keeps the old assignee in the detail and the list', async () => {
    const page = await renderSlideover({
      [LIST]: changeList(),
      [DETAIL]: fullDetail(),
      [ASSIGN]: () => {
        throw writeFailure(422, { code: 'jira_refused', message: 'Jira refused to assign ABC-1.', jiraMessage: 'User \'acc-me\' cannot be assigned issues.' })
      },
    })
    await field(page, 'assign-me').trigger('click')
    await page.flush()
    const error = field(page, 'assignee-error')
    expect(error.attributes('title')).toBe('Couldn\'t assign ABC-1 to Jack Example')
    expect(error.attributes('description')).toBe('Jira refused to assign ABC-1. Jira said: User \'acc-me\' cannot be assigned issues.')
    expect(pickerValue(page)).toBe(ALEX.accountId)
    expect(field(page, 'assignee').attributes('data-account-id')).toBe(ALEX.accountId)
    expect(row(page, 'assignee').text()).toBe('Alex Other')
    page.unmount()
  })

  it('says why when the gate refuses an unassignment', async () => {
    const page = await renderSlideover({
      [LIST]: changeList(),
      [DETAIL]: fullDetail(),
      [ASSIGN]: () => {
        throw writeFailure(403, { code: 'not_granted', message: 'You may not use jira-issues.write in this project.' })
      },
    })
    await pick(page, JIRA_ISSUES_UNASSIGN_VALUE)
    expect(field(page, 'assignee-error').attributes('title')).toBe('Couldn\'t unassign ABC-1')
    expect(field(page, 'assignee-error').attributes('description')).toBe('You may not use jira-issues.write in this project.')
    expect(pickerValue(page)).toBe(ALEX.accountId)
    page.unmount()
  })

  it('reads the people from the list on the issue’s own page, and assigns there', async () => {
    const page = await renderIssuePage({ [LIST]: changeList(), [DETAIL]: fullDetail(), [ASSIGN]: changeAnswer({ assignee: ME }) })
    expect(page.gate()).toBe('ready')
    expect(reads(page, '/workspaces/acme/jira-issues')).toHaveLength(1)
    expect(pickerOptions(page).map(option => option.value)).toEqual([ALEX.accountId, ME.accountId, JIRA_ISSUES_UNASSIGN_VALUE])

    await field(page, 'assign-me').trigger('click')
    await page.flush()
    expect(pickerValue(page)).toBe(ME.accountId)
    expect(writes(page)).toEqual([{ method: 'PUT', path: '/workspaces/acme/jira-issues/ABC-1/assignee', body: { accountId: ME.accountId } }])
    page.unmount()
  })

  it('still shows the assignee and offers Unassign when the people cannot be read', async () => {
    const page = await renderIssuePage({
      [LIST]: () => {
        throw writeFailure(504, { code: 'jira_unreachable', message: 'Jira did not answer.' })
      },
      [DETAIL]: fullDetail(),
    })
    expect(pickerValue(page)).toBe(ALEX.accountId)
    expect(pickerOptions(page).map(option => option.label)).toEqual(['Alex Other', 'Unassign'])
    expect(field(page, 'assign-me').exists()).toBe(false)
    expect(field(page, 'assignee-people-error').text()).toContain('Jira did not answer.')
    page.unmount()
  })
})

describe('without the jira-issues.write tool', () => {
  it('shows the plain status and assignee, with no controls, in the slide-over', async () => {
    const page = await renderSlideover({ [LIST]: changeList(), [DETAIL]: fullDetail() }, { registry: READER })
    expect(field(page, 'status').element.getAttribute('data-ui')).toBe('UBadge')
    expect(field(page, 'status').attributes('label')).toBe('In Progress')
    expect(field(page, 'assignee').text()).toBe('Alex Other')
    expect(page.wrapper.findAllComponents({ name: 'UDropdownMenu' }).some(menu => menu.attributes('data-testid') === 'jira-issues-detail-status-menu')).toBe(false)
    expect(field(page, 'assignee-picker').exists()).toBe(false)
    expect(field(page, 'assign-me').exists()).toBe(false)
    page.unmount()
  })

  it('shows the plain values on the issue’s own page without reading the list', async () => {
    const page = await renderIssuePage({ [DETAIL]: fullDetail() }, { registry: READER })
    expect(field(page, 'status').element.getAttribute('data-ui')).toBe('UBadge')
    expect(field(page, 'assignee').text()).toBe('Alex Other')
    expect(field(page, 'assignee-picker').exists()).toBe(false)
    expect(reads(page, '/workspaces/acme/jira-issues')).toEqual([])
    page.unmount()
  })
})
