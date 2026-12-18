<script setup lang="ts">
import type { JiraIssueChangeResponse, JiraIssueDetail, JiraStatus } from '../../src/wire'

const props = defineProps<{
  slug: string
  issue: JiraIssueDetail
  reachableStatuses: JiraStatus[]
  refreshing: boolean
}>()

const emit = defineEmits<{
  /** The parent issue's link was clicked plainly. */
  open: [key: string]
  /** A status or assignee change landed (from DetailStatus or DetailAssignee). */
  changed: [change: JiraIssueChangeResponse]
  statusUnreachable: [reason: string]
}>()

const type = computed(() => jiraIssuesTypeMeta(props.issue.type))
const priority = computed(() => jiraIssuesPriorityMeta(props.issue.priority))
const parentType = computed(() => (props.issue.parent ? jiraIssuesTypeMeta(props.issue.parent.type) : null))
const sprintDetail = computed(() => (props.issue.sprint ? jiraIssuesSprintDetail(props.issue.sprint) : null))
</script>

<template>
  <dl class="grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-2 text-sm" data-testid="jira-issues-detail-fields">
    <dt class="text-muted">
      Status
    </dt>
    <dd class="min-w-0">
      <JiraIssuesDetailStatus
        :slug="slug"
        :issue="issue"
        :reachable-statuses="reachableStatuses"
        :refreshing="refreshing"
        @changed="change => emit('changed', change)"
        @status-unreachable="reason => emit('statusUnreachable', reason)"
      />
    </dd>

    <dt class="text-muted">
      Assignee
    </dt>
    <dd class="min-w-0">
      <JiraIssuesDetailAssignee :slug="slug" :issue="issue" @changed="change => emit('changed', change)" />
    </dd>

    <dt class="text-muted">
      Reporter
    </dt>
    <dd class="flex min-w-0 items-center gap-1.5" data-testid="jira-issues-detail-reporter">
      <template v-if="issue.reporter">
        <UAvatar :src="issue.reporter.avatarUrl ?? undefined" :alt="issue.reporter.displayName" size="2xs" />
        <span class="truncate">{{ issue.reporter.displayName }}</span>
      </template>
      <span v-else class="text-dimmed">None</span>
    </dd>

    <dt class="text-muted">
      Type
    </dt>
    <dd class="flex min-w-0 items-center gap-1.5" data-testid="jira-issues-detail-type">
      <UIcon :name="type.icon" class="size-4 shrink-0" :class="type.class" />
      <span class="truncate">{{ type.label }}</span>
    </dd>

    <dt class="text-muted">
      Priority
    </dt>
    <dd class="flex min-w-0 items-center gap-1.5" data-testid="jira-issues-detail-priority">
      <UIcon :name="priority.icon" class="size-4 shrink-0" :class="priority.class" />
      <span :class="issue.priority ? '' : 'text-dimmed'">{{ priority.label }}</span>
    </dd>

    <dt class="text-muted">
      Parent
    </dt>
    <dd class="flex min-w-0 items-center gap-1.5" data-testid="jira-issues-detail-parent">
      <template v-if="issue.parent && parentType">
        <UIcon :name="parentType.icon" class="size-4 shrink-0" :class="parentType.class" :aria-label="parentType.label" />
        <JiraIssuesIssueLink
          :issue-key="issue.parent.key"
          class="shrink-0 font-mono text-primary underline underline-offset-2"
          data-testid="jira-issues-detail-parent-link"
          @open="key => emit('open', key)"
        >
          {{ issue.parent.key }}
        </JiraIssuesIssueLink>
        <span class="truncate text-muted" :title="issue.parent.summary">{{ issue.parent.summary }}</span>
      </template>
      <span v-else class="text-dimmed">None</span>
    </dd>

    <dt class="text-muted">
      Sprint
    </dt>
    <dd class="flex min-w-0 flex-wrap items-center gap-x-2" data-testid="jira-issues-detail-sprint">
      <template v-if="issue.sprint">
        <span>{{ issue.sprint.name }}</span>
        <span class="text-xs text-muted">{{ sprintDetail }}</span>
      </template>
      <span v-else class="text-dimmed">Backlog</span>
    </dd>

    <dt class="text-muted">
      Story points
    </dt>
    <dd data-testid="jira-issues-detail-story-points">
      <span v-if="issue.storyPoints !== null">{{ issue.storyPoints }}</span>
      <span v-else class="text-dimmed">None</span>
    </dd>

    <dt class="text-muted">
      Labels
    </dt>
    <dd class="flex min-w-0 flex-wrap items-center gap-1.5" data-testid="jira-issues-detail-labels">
      <UBadge
        v-for="label in issue.labels"
        :key="label"
        :label="label"
        icon="i-lucide-tag"
        color="neutral"
        variant="outline"
        size="sm"
        data-testid="jira-issues-detail-label"
      />
      <span v-if="issue.labels.length === 0" class="text-dimmed">None</span>
    </dd>

    <dt class="text-muted">
      Created
    </dt>
    <dd data-testid="jira-issues-detail-created">
      <time :datetime="issue.created">{{ jiraIssuesDateTimeLabel(issue.created) }}</time>
    </dd>

    <dt class="text-muted">
      Updated
    </dt>
    <dd data-testid="jira-issues-detail-updated">
      <time :datetime="issue.updated">{{ jiraIssuesDateTimeLabel(issue.updated) }}</time>
    </dd>
  </dl>
</template>
