<script setup lang="ts">
defineProps<{
  /** Markdown converted from Jira's document format; null when the issue has none. */
  description: string | null
}>()
</script>

<template>
  <section class="flex flex-col gap-2" data-testid="jira-issues-detail-description">
    <h2 class="text-sm font-semibold text-highlighted">
      Description
    </h2>
    <JiraIssuesMarkdown v-if="description?.trim()" :source="description" data-testid="jira-issues-detail-description-body" />
    <p v-else class="text-sm text-dimmed">
      No description.
    </p>
  </section>
</template>
