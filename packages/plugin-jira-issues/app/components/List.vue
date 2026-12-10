<script setup lang="ts">
import { JIRA_ISSUE_LIST_LIMIT } from '../../src/wire'

const props = defineProps<{ slug: string }>()

/** A row asked to open its issue. */
const emit = defineEmits<{ open: [key: string] }>()

const { issues, projectKeys, truncated, list, error, loading, refreshing, refresh } = useJiraIssuesList(props.slug)

// Grouping, then which issues show: each step is a plain function of the one list.
const { groupBy } = useJiraIssuesGrouping(props.slug, issues)
const groups = computed(() => jiraIssuesGroupIssues(groupBy.value, issues.value))
// The toolbar's search, people filter and Show done hide issues; each group's counts still describe the whole group.
const { filters, showDone, clear: clearFilters } = useJiraIssuesFilters(props.slug, () => list.value?.me ?? null)
const visible = computed(() => jiraIssuesFilterGroups(groups.value, issue => jiraIssuesMatchesFilters(issue, filters.value)))
// Every listed issue is done and done ones are hidden: that, rather than the search or the people, is why none shows.
const allDone = computed(() => !showDone.value && issues.value.every(issue => jiraIssuesIsDone(issue)))
function showDoneIssues() {
  showDone.value = true
}

const errorText = computed(() => (error.value ? jiraIssuesLoadErrorText(error.value) : ''))
const projectKeysText = computed(() => projectKeys.value.join(', '))
</script>

<template>
  <div class="flex flex-col gap-3" data-testid="jira-issues-list">
    <UEmpty
      v-if="error && !list"
      icon="i-lucide-circle-x"
      title="Couldn't read the Jira issues"
      :description="errorText"
      :actions="[{ label: 'Try again', icon: 'i-lucide-refresh-cw', onClick: () => refresh() }]"
      data-testid="jira-issues-error"
    />
    <div v-else-if="loading" class="flex flex-col gap-3" data-testid="jira-issues-loading">
      <USkeleton v-for="index in 4" :key="index" class="h-24 w-full" />
    </div>
    <template v-else-if="list">
      <UAlert
        v-if="error"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-x"
        title="Couldn't read the Jira issues again"
        :description="`${errorText} Showing the list as it was last read.`"
        data-testid="jira-issues-reread-error"
      >
        <template #actions>
          <UButton
            label="Try again"
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="outline"
            size="sm"
            :loading="refreshing"
            data-testid="jira-issues-reread-retry"
            @click="refresh()"
          />
        </template>
      </UAlert>
      <UEmpty
        v-if="projectKeys.length === 0"
        icon="i-lucide-folder-x"
        title="No Jira projects"
        description="This project's Jira connection names no Jira project keys. Add them to the connection to list their issues."
        data-testid="jira-issues-no-projects"
      />
      <UEmpty
        v-else-if="issues.length === 0"
        icon="i-lucide-list-todo"
        title="No Jira issues"
        :description="`Jira has no open issues in ${projectKeysText}.`"
        data-testid="jira-issues-empty"
      />
      <UEmpty
        v-else-if="allDone"
        icon="i-lucide-circle-check"
        title="No open issues"
        :description="`Every issue listed in ${projectKeysText} is done.`"
        :actions="[{ label: 'Show done', icon: 'i-lucide-eye', color: 'neutral', variant: 'outline', onClick: () => showDoneIssues() }]"
        data-testid="jira-issues-all-done"
      />
      <UEmpty
        v-else-if="visible.length === 0"
        icon="i-lucide-search-x"
        title="No issues match"
        :description="`No issue listed in ${projectKeysText} matches the search and the people chosen.`"
        :actions="[{ label: 'Clear filters', icon: 'i-lucide-filter-x', color: 'neutral', variant: 'outline', onClick: () => clearFilters() }]"
        data-testid="jira-issues-no-match"
      />
      <template v-else>
        <JiraIssuesGroup
          v-for="group in visible"
          :key="group.key"
          :slug="slug"
          :group="group"
          @open="key => emit('open', key)"
        />
      </template>

      <p v-if="truncated" class="text-[12px] text-muted" data-testid="jira-issues-truncated">
        Showing the {{ JIRA_ISSUE_LIST_LIMIT }} most recently updated issues. Jira holds more; the least recently updated are left out.
      </p>
    </template>
  </div>
</template>
