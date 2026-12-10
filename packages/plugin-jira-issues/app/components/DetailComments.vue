<script setup lang="ts">
import { JIRA_COMMENT_LIMIT, type JiraComment, type JiraIssueDetail } from '../../src/wire'

// The issue's comments, oldest first, and under them the box for a new one when the person holds `jira-issues.comment`
// in this project (the registry the page's gate reads). `added` carries the posted comment to the detail, which
// appends it.
const props = defineProps<{
  slug: string
  issue: JiraIssueDetail
  comments: JiraComment[]
  /** The issue has older comments than these. */
  commentsTruncated: boolean
}>()

defineEmits<{ added: [comment: JiraComment] }>()

const { registry } = useWorkspaceRegistry(toRef(props, 'slug'))
const canComment = computed(() => jiraIssuesCanComment(registry.value))
</script>

<template>
  <section class="flex flex-col gap-3" data-testid="jira-issues-detail-comments">
    <h2 class="text-sm font-semibold text-highlighted">
      Comments
      <span v-if="comments.length" class="font-normal text-muted" data-testid="jira-issues-detail-comment-count">({{ comments.length }})</span>
    </h2>

    <p v-if="commentsTruncated" class="text-xs text-muted" data-testid="jira-issues-detail-comments-truncated">
      Showing the latest {{ JIRA_COMMENT_LIMIT }} comments.
      <a v-if="jiraIssuesSafeUrl(issue.url)" :href="issue.url" target="_blank" rel="noopener noreferrer" class="text-primary underline underline-offset-2">Older ones are in Jira.</a>
    </p>

    <p v-if="comments.length === 0" class="text-sm text-muted" data-testid="jira-issues-detail-comments-empty">
      No comments yet.
    </p>

    <ul v-else class="flex flex-col gap-3">
      <li
        v-for="comment in comments"
        :key="comment.id"
        class="rounded-md border border-default p-3"
        data-testid="jira-issues-detail-comment"
        :data-comment-id="comment.id"
      >
        <div class="mb-2 flex min-w-0 items-center gap-2 text-xs text-muted">
          <UAvatar
            v-if="comment.author"
            :src="comment.author.avatarUrl ?? undefined"
            :alt="comment.author.displayName"
            size="3xs"
          />
          <span class="truncate font-medium text-default" data-testid="jira-issues-detail-comment-author">{{ comment.author?.displayName ?? 'Unknown author' }}</span>
          <time :datetime="comment.created" data-testid="jira-issues-detail-comment-time">{{ jiraIssuesDateTimeLabel(comment.created) }}</time>
          <span v-if="comment.updated !== comment.created" :title="jiraIssuesDateTimeLabel(comment.updated)">(edited)</span>
          <a
            v-if="jiraIssuesSafeUrl(comment.url)"
            :href="comment.url"
            target="_blank"
            rel="noopener noreferrer"
            class="ms-auto shrink-0 hover:text-highlighted"
            aria-label="Open this comment in Jira"
            data-testid="jira-issues-detail-comment-link"
          >
            <UIcon name="i-lucide-external-link" class="size-3.5" />
          </a>
        </div>
        <JiraIssuesMarkdown :source="comment.body" data-testid="jira-issues-detail-comment-body" />
      </li>
    </ul>

    <JiraIssuesDetailCommentForm
      v-if="canComment"
      :slug="slug"
      :issue-key="issue.key"
      @added="comment => $emit('added', comment)"
    />
  </section>
</template>
