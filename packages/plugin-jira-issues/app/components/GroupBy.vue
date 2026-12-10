<script setup lang="ts">
import { JIRA_ISSUES_GROUP_BY_OPTIONS } from '../utils/jira-issues-grouping'

const props = defineProps<{ slug: string }>()

const { issues } = useJiraIssuesList(props.slug)
const { groupBy } = useJiraIssuesGrouping(props.slug, issues)

const items = JIRA_ISSUES_GROUP_BY_OPTIONS.map(option => ({ ...option }))

const selected = computed({
  get: () => groupBy.value,
  set: (value: string) => {
    if (jiraIssuesIsGroupBy(value)) groupBy.value = value
  },
})
</script>

<template>
  <div class="flex items-center gap-2" data-testid="jira-issues-group-by">
    <span class="text-xs text-muted">Group by</span>
    <USelect
      v-model="selected"
      :items="items"
      :icon="JIRA_ISSUES_GROUP_BY_OPTIONS.find(option => option.value === groupBy)?.icon"
      size="sm"
      class="w-36"
      aria-label="Group the issues by"
      data-testid="jira-issues-group-by-select"
    />
  </div>
</template>
