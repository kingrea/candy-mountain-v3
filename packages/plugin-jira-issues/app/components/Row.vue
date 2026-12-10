<script setup lang="ts">
import type { JiraIssue } from '../../src/wire'

const props = defineProps<{ issue: JiraIssue }>()

/** Asks to open the issue: the row's one way out, re-emitted by the group and the list up to the page. */
const emit = defineEmits<{ open: [key: string] }>()

const type = computed(() => jiraIssuesTypeMeta(props.issue.type))
const priority = computed(() => jiraIssuesPriorityMeta(props.issue.priority))
const status = computed(() => jiraIssuesStatusMeta(props.issue.status.category))
</script>

<template>
  <div
    class="group @container/row flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-elevated/60 @md/row:gap-3"
    data-testid="jira-issues-row"
    :data-issue-key="issue.key"
    @click="emit('open', issue.key)"
  >
    <span class="flex w-5 shrink-0 justify-center" :title="`Priority: ${priority.label}`" data-testid="jira-issues-row-priority">
      <UIcon :name="priority.icon" class="size-4" :class="priority.class" />
      <span class="sr-only">{{ priority.label }}</span>
    </span>

    <span class="w-20 shrink-0 truncate font-mono text-xs text-muted @md/row:w-24" data-testid="jira-issues-row-key">{{ issue.key }}</span>

    <!--
      A link to the issue's own page, so the row is reachable by keyboard and the issue opens in a new tab on a modified
      or middle click; a plain click or Enter asks to open it here, as a click elsewhere on the row does.
    -->
    <JiraIssuesIssueLink
      :issue-key="issue.key"
      class="min-w-16 flex-1 truncate rounded-sm text-left text-default focus-visible:outline-2 focus-visible:outline-primary"
      :title="issue.summary"
      data-testid="jira-issues-row-summary"
      @open="key => emit('open', key)"
    >
      {{ issue.summary }}
    </JiraIssuesIssueLink>

    <UBadge
      :label="issue.status.name"
      :color="status.color"
      variant="subtle"
      size="sm"
      class="hidden w-28 shrink-0 justify-center truncate @md/row:inline-flex"
      data-testid="jira-issues-row-status"
    />
    <UIcon :name="status.icon" class="size-4 shrink-0 @md/row:hidden" :class="status.class" :aria-label="issue.status.name" />

    <span
      class="flex shrink-0 items-center gap-1 text-xs text-muted @4xl/row:w-24"
      :title="type.label"
      data-testid="jira-issues-row-type"
    >
      <UIcon :name="type.icon" class="size-3.5 shrink-0" :class="type.class" />
      <span class="sr-only @4xl/row:not-sr-only @4xl/row:truncate">{{ type.label }}</span>
    </span>

    <span class="hidden w-36 shrink-0 items-center gap-1.5 text-xs @2xl/row:flex" data-testid="jira-issues-row-assignee">
      <template v-if="issue.assignee">
        <UAvatar :src="issue.assignee.avatarUrl ?? undefined" :alt="issue.assignee.displayName" size="3xs" />
        <span class="truncate text-muted">{{ issue.assignee.displayName }}</span>
      </template>
      <span v-else class="truncate text-dimmed">Unassigned</span>
    </span>
  </div>
</template>
