<script setup lang="ts">
// This script runs even while the gate locks the page, so everything that reads the daemon is a component in the slot.
const { slug } = useSelectedWorkspace()
const slideover = useJiraIssuesSlideover()

/** Where a row's click lands, with the issue's key: the issue opens in the slide-over (`?issue=<KEY>`). */
function openIssue(key: string) {
  void slideover.open(key)
}
</script>

<template>
  <PluginViewGate plugin="jira-issues" view="jira-issues">
    <UDashboardPanel id="jira-issues" data-testid="jira-issues-panel">
      <template #header>
        <UDashboardNavbar title="Jira" />
        <UDashboardToolbar v-if="slug">
          <JiraIssuesToolbar :key="slug" :slug="slug" />
        </UDashboardToolbar>
      </template>

      <template #body>
        <JiraIssuesList v-if="slug" :key="slug" :slug="slug" @open="openIssue" />
        <JiraIssuesSlideover v-if="slug" :key="slug" :slug="slug" />
      </template>
    </UDashboardPanel>
  </PluginViewGate>
</template>
