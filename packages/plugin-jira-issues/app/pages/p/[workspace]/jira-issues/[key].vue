<script setup lang="ts">
// One Jira issue at its own address, `/p/<project>/jira-issues/<KEY>` (the wire's jiraIssueViewRoute): what agents link
// to. Gated like the list; this script runs even while the gate locks the page, so the read is in the slot's component.
const route = useRoute()
const { slug } = useSelectedWorkspace()
const issueKey = computed(() => String(route.params.key ?? ''))
const summary = ref<string | null>(null)

watch([slug, issueKey], () => {
  summary.value = null
})

useHead({ title: () => (summary.value ? `${issueKey.value}: ${summary.value}` : issueKey.value) })

/** A linked issue (the parent) opens at its own address. */
function openIssue(key: string) {
  if (slug.value) return navigateTo(jiraIssuesPagePath(slug.value, key))
}
</script>

<template>
  <PluginViewGate plugin="jira-issues" view="jira-issues">
    <UDashboardPanel id="jira-issue" data-testid="jira-issue-panel">
      <template #header>
        <UDashboardNavbar :title="issueKey" :ui="{ title: 'font-mono' }">
          <template #leading>
            <UButton
              v-if="slug"
              :to="jiraIssuesPagePath(slug)"
              icon="i-lucide-arrow-left"
              color="neutral"
              variant="ghost"
              aria-label="Back to the Jira issues"
              data-testid="jira-issue-back"
            />
          </template>
        </UDashboardNavbar>
      </template>

      <template #body>
        <div class="mx-auto w-full max-w-4xl">
          <JiraIssuesDetail
            v-if="slug && issueKey"
            :key="`${slug}:${issueKey}`"
            :slug="slug"
            :issue-key="issueKey"
            @open="openIssue"
            @loaded="summary = $event.summary"
          />
        </div>
      </template>
    </UDashboardPanel>
  </PluginViewGate>
</template>
