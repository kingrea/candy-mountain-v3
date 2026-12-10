<script setup lang="ts">
defineProps<{ slug: string }>()
</script>

<template>
  <!--
    The list's controls, one component each with its own per-project state: the search and filters, then the grouping
    choice, go before the read status, which stays at the end.
  -->
  <div class="flex w-full flex-wrap items-center gap-3 py-2" data-testid="jira-issues-toolbar">
    <JiraIssuesFilters :slug="slug" />
    <JiraIssuesGroupBy :slug="slug" />
    <JiraIssuesReadStatus :slug="slug" class="ms-auto" />
  </div>
</template>
