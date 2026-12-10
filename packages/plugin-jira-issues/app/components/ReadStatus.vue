<script setup lang="ts">
const props = defineProps<{ slug: string }>()

const { readAt, pending, refresh } = useJiraIssuesList(props.slug)

const label = computed(() => (readAt.value ? jiraIssuesReadAtLabel(readAt.value) : null))
</script>

<template>
  <div class="flex items-center gap-3 text-xs text-muted" data-testid="jira-issues-read-status">
    <time
      v-if="readAt && label"
      :datetime="readAt"
      :title="label.full"
      data-testid="jira-issues-read-at"
    >Read from Jira {{ label.short }}</time>
    <UButton
      label="Refresh"
      icon="i-lucide-refresh-cw"
      color="neutral"
      variant="outline"
      size="sm"
      :loading="pending"
      aria-label="Read the issues from Jira again"
      data-testid="jira-issues-refresh"
      @click="refresh({ fresh: true })"
    />
  </div>
</template>
