// @vitest-environment happy-dom
import { layerApiError, layerRegistry, renderLayerPage, type LayerApi, type LayerPage, type RenderLayerPageOptions } from '@crab-shack/platform-web/test'
import { describe, expect, it } from 'vitest'
import { defineComponent, h, ref, type Component } from 'vue'
import JiraIssuesPage from '../../app/pages/p/[workspace]/jira-issues/index.vue'
import JiraIssuePage from '../../app/pages/p/[workspace]/jira-issues/[key].vue'
import { jiraIssuesCanComment, jiraIssuesCommentAuthorNote, jiraIssuesCommentDraftState } from '../../app/utils/jira-issues-comment'
import { JIRA_COMMENT_MAX_LENGTH, jiraIssueViewRoute, type JiraIssuesErrorBody } from '../../src/wire'
import { fullDetail, jiraComment } from './jira-issues-detail-fixtures'
import { ME, sprintList } from './jira-issues-fixtures'

const LIST = 'GET /workspaces/acme/jira-issues'
const DETAIL = 'GET /workspaces/acme/jira-issues/ABC-1'
const POST = 'POST /workspaces/acme/jira-issues/ABC-1/comments'
const COMMENTS_PATH = '/workspaces/acme/jira-issues/ABC-1/comments'
const commenter = layerRegistry({ accessLevel: 'write', tools: ['jira-issues.read', 'jira-issues.comment'] })
const reader = layerRegistry({ accessLevel: 'read', tools: ['jira-issues.read'] })

/** A failed answer of the comments route, as the daemon sends it: the status and the routes' error body. */
function routeFailure(status: number, error: JiraIssuesErrorBody['error']) {
  return Object.assign(layerApiError(error.code, error.message, status), { data: { error } })
}

async function renderSlideover(api: LayerApi, options: Omit<RenderLayerPageOptions, 'api'> = {}) {
  return renderLayerPage(JiraIssuesPage, { registry: commenter, route: '/p/acme/jira-issues?issue=ABC-1', ...options, api: { [LIST]: sprintList(), [DETAIL]: fullDetail(), ...api } })
}

/** The issue's own page, with the route Nuxt generates from its file added to the kit's router (as the detail test does). */
async function renderIssuePage(api: LayerApi, options: Omit<RenderLayerPageOptions, 'api'> = {}) {
  const shown = ref(false)
  const Host = defineComponent({ setup: () => () => (shown.value ? h(JiraIssuePage as Component) : null) })
  const page = await renderLayerPage(Host, { registry: commenter, ...options, api: { [DETAIL]: fullDetail(), ...api } })
  page.router.addRoute({ path: '/p/:workspace/jira-issues/:key', name: 'p-workspace-jira-issues-key', component: { render: () => null } })
  await page.router.push(jiraIssueViewRoute('p', 'acme', 'ABC-1'))
  shown.value = true
  await page.flush()
  return page
}

const box = (page: LayerPage) => page.byTestId('jira-issues-comment-form')
const input = (page: LayerPage) => page.byTestId('jira-issues-comment-input')
const submit = (page: LayerPage) => page.byTestId('jira-issues-comment-submit')
const commentIds = (page: LayerPage) => page.findAll('[data-testid="jira-issues-detail-comment"]').map(comment => comment.attributes('data-comment-id'))
const posts = (page: LayerPage) => page.calls.filter(call => call.path === COMMENTS_PATH)

async function write(page: LayerPage, text: string) {
  await input(page).setValue(text)
  await page.flush()
}

/** Posts the draft as the Comment button does: it is the form's submit button. */
async function post(page: LayerPage) {
  expect(submit(page).attributes('type')).toBe('submit')
  await box(page).trigger('submit')
  await page.flush()
}

describe('commenting on a Jira issue', () => {
  it('posts the markdown as written and shows the comment under the others at once', async () => {
    const posted = jiraComment('20000', { author: ME, body: 'Deployed to **staging**.\n\n- checked SSO' })
    const page = await renderSlideover({ [POST]: { comment: posted } })
    expect(commentIds(page)).toEqual(['10010', '10011'])
    expect(input(page).attributes('placeholder')).toBe('Add a comment (markdown)')

    await write(page, 'Deployed to **staging**.\n\n- checked SSO')
    expect(submit(page).attributes('disabled')).toBeUndefined()
    await post(page)

    expect(posts(page).map(({ method, body }) => ({ method, body }))).toEqual([{ method: 'POST', body: { body: 'Deployed to **staging**.\n\n- checked SSO' } }])
    expect(commentIds(page)).toEqual(['10010', '10011', '20000'])
    expect(page.byTestId('jira-issues-detail-comment-count').text()).toBe('(3)')
    const added = page.find('[data-comment-id="20000"]')
    expect(added.find('[data-testid="jira-issues-detail-comment-author"]').text()).toBe('Jack Example')
    expect(added.find('[data-testid="jira-issues-detail-comment-body"] strong').text()).toBe('staging')
    // The box is emptied for the next comment, and nothing else is read again.
    expect((input(page).element as HTMLTextAreaElement).value).toBe('')
    expect(submit(page).attributes('disabled')).toBeDefined()
    expect(page.byTestId('jira-issues-comment-error').exists()).toBe(false)
    expect(page.calls.filter(call => call.path === '/workspaces/acme/jira-issues/ABC-1')).toHaveLength(1)
    page.unmount()
  })

  it('cannot post an empty or whitespace-only comment', async () => {
    const page = await renderSlideover({ [POST]: { comment: jiraComment('20000') } })
    expect(submit(page).attributes('disabled')).toBeDefined()
    await write(page, '   \n\t  \n')
    expect(submit(page).attributes('disabled')).toBeDefined()
    // Not even by submitting the form some other way (Enter in a field, a script).
    await box(page).trigger('submit')
    await page.flush()
    expect(posts(page)).toEqual([])
    await write(page, ' x ')
    expect(submit(page).attributes('disabled')).toBeUndefined()
    page.unmount()
  })

  it('keeps the draft and shows Jira’s reason when posting fails, and posts it on a later try', async () => {
    let fail = true
    const page = await renderSlideover({
      [POST]: () => {
        if (!fail) return { comment: jiraComment('20001', { body: 'Needs a **retest**' }) }
        throw routeFailure(422, { code: 'jira_refused', message: 'Jira refused to add the comment to ABC-1.', jiraMessage: 'Comment body is too complex.' })
      },
    })
    await write(page, 'Needs a **retest**')
    await post(page)

    const error = page.byTestId('jira-issues-comment-error')
    expect(error.attributes('title')).toBe('Comment not posted')
    expect(error.attributes('description')).toBe('Jira refused to add the comment to ABC-1. Jira said: Comment body is too complex.')
    expect((input(page).element as HTMLTextAreaElement).value).toBe('Needs a **retest**')
    expect(commentIds(page)).toEqual(['10010', '10011'])
    expect(submit(page).attributes('disabled')).toBeUndefined()

    fail = false
    await post(page)
    expect(posts(page)).toHaveLength(2)
    expect(page.byTestId('jira-issues-comment-error').exists()).toBe(false)
    expect(commentIds(page)).toEqual(['10010', '10011', '20001'])
    expect((input(page).element as HTMLTextAreaElement).value).toBe('')
    page.unmount()
  })

  it.each([
    ['Jira’s rate limit, with the wait', routeFailure(429, { code: 'jira_rate_limited', message: 'Jira asked to slow down.', retryAfterSeconds: 30 }), 'Jira asked to slow down. Jira asked to wait 30 seconds before trying again.'],
    ['Jira out of reach', routeFailure(504, { code: 'jira_unreachable', message: 'Jira did not answer.' }), 'Jira did not answer.'],
    ['a body the route refuses', routeFailure(400, { code: 'invalid_request', message: 'The comment has nothing Jira would show.' }), 'The comment has nothing Jira would show.'],
    ['the gate: the tool taken away meanwhile', layerApiError('not_granted', 'You do not have the jira-issues.comment tool in this project.', 403), 'You do not have the jira-issues.comment tool in this project.'],
    ['the gate: the connection no longer ready', layerApiError('not_ready', 'Jira is not set up for this project.', 409), 'Jira is not set up for this project.'],
  ])('shows the reason for %s and keeps the draft', async (_, failure, reason) => {
    const page = await renderSlideover({ [POST]: () => { throw failure } })
    await write(page, '[the runbook](https://example.com)')
    await post(page)
    expect(page.byTestId('jira-issues-comment-error').attributes('description')).toBe(reason)
    expect((input(page).element as HTMLTextAreaElement).value).toBe('[the runbook](https://example.com)')
    expect(commentIds(page)).toEqual(['10010', '10011'])
    page.unmount()
  })

  it('posts once for one comment, however often it is asked while the post is under way', async () => {
    let release: () => void = () => {}
    const page = await renderSlideover({
      [POST]: () => new Promise((resolve) => { release = () => resolve({ comment: jiraComment('20002') }) }),
    })
    await write(page, 'Only once')
    await submit(page).trigger('click')
    await box(page).trigger('submit')
    await box(page).trigger('submit')
    await page.flush()
    expect(posts(page)).toHaveLength(1)
    expect(submit(page).attributes('aria-busy')).toBe('true')
    expect(submit(page).attributes('disabled')).toBeDefined()
    expect(input(page).attributes('disabled')).toBeDefined()

    release()
    await page.flush()
    expect(posts(page)).toHaveLength(1)
    expect(commentIds(page)).toEqual(['10010', '10011', '20002'])
    expect(input(page).attributes('disabled')).toBeUndefined()
    page.unmount()
  })

  it('counts near the length limit and will not post past it', async () => {
    const page = await renderSlideover({ [POST]: { comment: jiraComment('20003') } })
    await write(page, 'x'.repeat(1_000))
    expect(page.byTestId('jira-issues-comment-length').exists()).toBe(false)

    await write(page, 'x'.repeat(JIRA_COMMENT_MAX_LENGTH))
    expect(page.byTestId('jira-issues-comment-length').text()).toBe('32,000 characters of at most 32,000 characters.')
    expect(submit(page).attributes('disabled')).toBeUndefined()

    await write(page, 'x'.repeat(JIRA_COMMENT_MAX_LENGTH + 1))
    expect(page.byTestId('jira-issues-comment-length').text()).toBe('32,001 characters, 1 character over the limit of 32,000 characters. Shorten the comment to post it.')
    expect(input(page).attributes('aria-invalid')).toBe('true')
    expect(submit(page).attributes('disabled')).toBeDefined()
    await box(page).trigger('submit')
    await page.flush()
    expect(posts(page)).toEqual([])
    page.unmount()
  })

  it('says the comment is posted under the token owner’s name, naming them when the list has been read', async () => {
    const slideover = await renderSlideover({})
    expect(slideover.byTestId('jira-issues-comment-author-note').text()).toBe('Jira will show this comment as written by Jack Example, whose API token this project\'s Jira connection uses.')
    slideover.unmount()

    // The issue's own page reads no list, and asks for none to learn the name.
    const page = await renderIssuePage({})
    expect(page.byTestId('jira-issues-comment-author-note').text()).toBe('Jira will show this comment as written by the person whose API token this project\'s Jira connection uses.')
    expect(page.calls.filter(call => call.path === '/workspaces/acme/jira-issues')).toEqual([])
    page.unmount()
  })

  it('posts from the issue’s own page too', async () => {
    const page = await renderIssuePage({ [POST]: { comment: jiraComment('20004') } })
    await write(page, 'From the page')
    await post(page)
    expect(posts(page).map(call => call.body)).toEqual([{ body: 'From the page' }])
    expect(commentIds(page)).toEqual(['10010', '10011', '20004'])
    page.unmount()
  })

  it('shows the comments and no box to a person without the comment tool', async () => {
    const slideover = await renderSlideover({}, { registry: reader })
    expect(commentIds(slideover)).toEqual(['10010', '10011'])
    expect(box(slideover).exists()).toBe(false)
    expect(slideover.byTestId('jira-issues-comment-author-note').exists()).toBe(false)
    slideover.unmount()

    // Holding the write tool is not holding the comment tool.
    const page = await renderIssuePage({}, { registry: layerRegistry({ accessLevel: 'write', tools: ['jira-issues.read', 'jira-issues.write'] }) })
    expect(commentIds(page)).toEqual(['10010', '10011'])
    expect(box(page).exists()).toBe(false)
    page.unmount()
  })
})

describe('the comment box’s rules', () => {
  it('reads the comment tool from the registry, for this plugin only', () => {
    expect(jiraIssuesCanComment(commenter)).toBe(true)
    expect(jiraIssuesCanComment(reader)).toBe(false)
    expect(jiraIssuesCanComment(null)).toBe(false)
    const elsewhere = layerRegistry({ access: 'denied', others: [{ plugin: 'issues', tools: ['jira-issues.comment'] }] })
    expect(jiraIssuesCanComment(elsewhere)).toBe(false)
  })

  it('takes a draft by the route’s measures', () => {
    expect(jiraIssuesCommentDraftState('')).toEqual({ postable: false, reason: 'empty' })
    expect(jiraIssuesCommentDraftState(' \n\t ')).toEqual({ postable: false, reason: 'empty' })
    expect(jiraIssuesCommentDraftState('  hi  ')).toEqual({ postable: true, length: 6 })
    expect(jiraIssuesCommentDraftState('x'.repeat(JIRA_COMMENT_MAX_LENGTH))).toEqual({ postable: true, length: JIRA_COMMENT_MAX_LENGTH })
    expect(jiraIssuesCommentDraftState(`${'x'.repeat(JIRA_COMMENT_MAX_LENGTH)}  `)).toEqual({ postable: false, reason: 'too_long', length: JIRA_COMMENT_MAX_LENGTH + 2, over: 2 })
  })

  it('words the author note with or without the token owner', () => {
    expect(jiraIssuesCommentAuthorNote(ME)).toContain('written by Jack Example')
    expect(jiraIssuesCommentAuthorNote(null)).not.toContain('undefined')
  })
})
