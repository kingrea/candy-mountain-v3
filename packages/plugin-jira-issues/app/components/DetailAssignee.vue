<script setup lang="ts">
import type { JiraIssueChangeResponse, JiraIssueDetail } from '../../src/wire'

// The issue's assignee: a plain value, or for a person holding `jira-issues.write` the assignee control
// (DetailAssigneePicker), which reads the assignable people from the list.
defineProps<{
  slug: string
  issue: JiraIssueDetail
}>()

/** The assign route's answer, which the detail takes in (and patches the list's entry from). */
const emit = defineEmits<{ changed: [change: JiraIssueChangeResponse] }>()

const { registry } = useWorkspaceRegistry()
const canWrite = computed(() => jiraIssuesCanWrite(registry.value))
</script>

<template>
  <JiraIssuesDetailAssigneePicker v-if="canWrite" :slug="slug" :issue="issue" @changed="change => emit('changed', change)" />
  <span v-else class="flex min-w-0 items-center gap-1.5" data-testid="jira-issues-detail-assignee">
    <template v-if="issue.assignee">
      <UAvatar :src="issue.assignee.avatarUrl ?? undefined" :alt="issue.assignee.displayName" size="2xs" />
      <span class="truncate">{{ issue.assignee.displayName }}</span>
    </template>
    <span v-else class="text-dimmed">Unassigned</span>
  </span>
</template>
