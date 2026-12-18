<script setup lang="ts">
import type { JiraIssueDetail } from '../../src/wire'

const props = defineProps<{
  slug: string
  /** The key as asked for, from the list or the address; the issue shown carries Jira's own. */
  issueKey: string
}>()

const emit = defineEmits<{
  /** The issue landed (again, after a change), for a title around it. */
  loaded: [issue: JiraIssueDetail]
  /** A linked issue (the parent) was clicked plainly: show it where this detail is. */
  open: [key: string]
}>()

// The one read of the issue, shared with whatever else shows it; its parts get the answer and report changes back.
const detail = useJiraIssuesDetail(props.slug, props.issueKey)
const { issue, reachableStatuses, comments, commentsTruncated, error, notFound, loading, pending } = detail
// If the re-read fails, show the refusal with the read error when the status control leaves the view.
const statusRefusal = ref('')

async function refresh(reason = statusRefusal.value) {
  statusRefusal.value = reason
  await detail.refresh()
  if (!error.value) statusRefusal.value = ''
}

watch(issue, (current) => {
  if (current) emit('loaded', current)
}, { immediate: true })

const readError = computed(() => (error.value ? jiraIssuesLoadErrorText(error.value) : ''))
const missingIssue = computed(() => (jiraIssuesIsIssueKey(props.issueKey)
  ? `Jira has no issue ${props.issueKey.toUpperCase()} that this project can see. It may have been deleted, the connection's Jira user may not be allowed to see it, or it is in a Jira project this project's Jira connection does not name.`
  : (error.value?.message ?? '')))

function readFailureText(message: string) {
  return statusRefusal.value ? `${message} ${statusRefusal.value}` : message
}
</script>

<template>
  <div class="flex flex-col gap-6" data-testid="jira-issues-detail" :data-issue-key="issueKey">
    <div v-if="loading" class="flex flex-col gap-4" data-testid="jira-issues-detail-loading">
      <USkeleton class="h-8 w-2/3" />
      <USkeleton class="h-40 w-full" />
      <USkeleton class="h-24 w-full" />
    </div>

    <UEmpty
      v-else-if="notFound && (!issue || statusRefusal)"
      icon="i-lucide-file-question"
      title="Jira issue not found"
      :description="readFailureText(missingIssue)"
      :actions="[{ label: 'Back to the Jira issues', icon: 'i-lucide-arrow-left', to: jiraIssuesPagePath(slug) }]"
      data-testid="jira-issues-detail-not-found"
    />

    <UEmpty
      v-else-if="!issue || (error && statusRefusal)"
      icon="i-lucide-circle-x"
      title="Couldn't read this Jira issue"
      :description="readFailureText(readError)"
      :actions="[{ label: 'Try again', icon: 'i-lucide-refresh-cw', loading: pending, onClick: () => refresh() }]"
      data-testid="jira-issues-detail-error"
    />

    <template v-else>
      <JiraIssuesDetailHeader :issue="issue" />
      <JiraIssuesDetailFields
        :slug="slug"
        :issue="issue"
        :reachable-statuses="reachableStatuses"
        :refreshing="pending"
        @open="key => emit('open', key)"
        @changed="detail.applyChange"
        @status-unreachable="refresh"
      />
      <JiraIssuesDetailDescription :description="issue.description" />
      <JiraIssuesDetailComments
        :slug="slug"
        :issue="issue"
        :comments="comments"
        :comments-truncated="commentsTruncated"
        @added="detail.addComment"
      />
    </template>
  </div>
</template>
