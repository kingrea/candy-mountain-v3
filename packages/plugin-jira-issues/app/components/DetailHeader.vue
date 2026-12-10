<script setup lang="ts">
import type { JiraIssueDetail } from '../../src/wire'

const props = defineProps<{ issue: JiraIssueDetail }>()

const type = computed(() => jiraIssuesTypeMeta(props.issue.type))
// The daemon builds the address from the connection's site; it is still checked like any address from Jira.
const jiraUrl = computed(() => jiraIssuesSafeUrl(props.issue.url))
</script>

<template>
  <header class="flex flex-col gap-2" data-testid="jira-issues-detail-header">
    <div class="flex items-center gap-2 text-sm text-muted">
      <UIcon :name="type.icon" class="size-4 shrink-0" :class="type.class" />
      <span class="font-mono" data-testid="jira-issues-detail-key">{{ issue.key }}</span>
      <UButton
        v-if="jiraUrl"
        :to="jiraUrl"
        target="_blank"
        rel="noopener noreferrer"
        external
        label="Open in Jira"
        trailing-icon="i-lucide-external-link"
        color="neutral"
        variant="ghost"
        size="xs"
        class="ms-auto"
        data-testid="jira-issues-detail-jira-link"
      />
    </div>
    <h1 class="text-xl font-semibold text-highlighted" data-testid="jira-issues-detail-summary">
      {{ issue.summary }}
    </h1>
  </header>
</template>
