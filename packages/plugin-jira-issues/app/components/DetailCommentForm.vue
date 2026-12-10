<script setup lang="ts">
import { JIRA_COMMENT_MAX_LENGTH, type JiraComment, type JiraIssueListResponse } from '../../src/wire'

// The box under an issue's comments for a person holding `jira-issues.comment`. Posting is not safe to repeat (a
// second post is a second comment), so a post runs at most once at a time, with the box held still while it does. The
// draft stays until Jira has the comment; a failure leaves it there with the reason.
const props = defineProps<{
  slug: string
  /** Jira's own key for the issue, as the detail answered it. */
  issueKey: string
}>()

const emit = defineEmits<{ added: [comment: JiraComment] }>()

const api = useJiraIssuesApi()
// The list's response as useJiraIssuesList keeps it, read without asking for it: its `me` is the token's owner. On the
// issue's own page no list has been read, and the note says the same without the name.
const list = useState<JiraIssueListResponse | null>(`${jiraIssuesListKey(props.slug)}:response`, () => null)

const draft = ref('')
const posting = ref(false)
const failure = ref<string | null>(null)

const state = computed(() => jiraIssuesCommentDraftState(draft.value))
const authorNote = computed(() => jiraIssuesCommentAuthorNote(list.value?.me ?? null))
/** Near the limit the box counts; past it, it says by how much and posting waits until the draft is shortened. */
const lengthNote = computed(() => {
  const current = state.value
  if (!current.postable && current.reason === 'too_long') {
    return `${jiraIssuesCharacterCount(current.length)}, ${jiraIssuesCharacterCount(current.over)} over the limit of ${jiraIssuesCharacterCount(JIRA_COMMENT_MAX_LENGTH)}. Shorten the comment to post it.`
  }
  if (current.postable && current.length >= JIRA_ISSUES_COMMENT_COUNT_FROM) {
    return `${jiraIssuesCharacterCount(current.length)} of at most ${jiraIssuesCharacterCount(JIRA_COMMENT_MAX_LENGTH)}.`
  }
  return null
})

async function post() {
  if (posting.value || !state.value.postable) return
  posting.value = true
  failure.value = null
  try {
    const { comment } = await api.addComment(props.slug, props.issueKey, { body: draft.value })
    emit('added', comment)
    draft.value = ''
  }
  catch (caught) {
    failure.value = jiraIssuesLoadErrorText(jiraIssuesLoadError(caught))
  }
  finally {
    posting.value = false
  }
}
</script>

<template>
  <form class="flex flex-col gap-2" data-testid="jira-issues-comment-form" @submit.prevent="post">
    <UTextarea
      v-model="draft"
      :rows="3"
      autoresize
      class="w-full"
      placeholder="Add a comment (markdown)"
      aria-label="New comment"
      :disabled="posting"
      :aria-invalid="!state.postable && state.reason === 'too_long'"
      data-testid="jira-issues-comment-input"
    />
    <p
      v-if="lengthNote"
      class="text-xs"
      :class="state.postable ? 'text-muted' : 'text-error'"
      data-testid="jira-issues-comment-length"
    >
      {{ lengthNote }}
    </p>
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      <UButton
        type="submit"
        size="sm"
        label="Comment"
        :loading="posting"
        :disabled="!state.postable || posting"
        data-testid="jira-issues-comment-submit"
      />
      <p class="min-w-0 flex-1 text-xs text-muted" data-testid="jira-issues-comment-author-note">
        {{ authorNote }}
      </p>
    </div>
    <UAlert
      v-if="failure"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="Comment not posted"
      :description="failure"
      data-testid="jira-issues-comment-error"
    />
  </form>
</template>
