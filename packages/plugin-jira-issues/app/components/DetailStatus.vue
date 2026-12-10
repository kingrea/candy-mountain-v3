<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { JiraIssueChangeResponse, JiraIssueDetail, JiraStatus } from '../../src/wire'

// The issue's status: a plain badge, or for a person holding `jira-issues.write` a button showing it that opens the
// statuses the issue can move to now. The button keeps showing the issue's status as the detail has it, so a refused
// move leaves the old one in place with the reason beneath.
const props = defineProps<{
  slug: string
  issue: JiraIssueDetail
  /** The statuses the issue can move to now, in Jira's workflow order; never the current one. */
  reachableStatuses: JiraStatus[]
}>()

/** The move route's answer, which the detail takes in (and patches the list's entry from). */
const emit = defineEmits<{ changed: [change: JiraIssueChangeResponse] }>()

const meta = computed(() => jiraIssuesStatusMeta(props.issue.status.category))

const { registry } = useWorkspaceRegistry()
const canWrite = computed(() => jiraIssuesCanWrite(registry.value))

const api = useJiraIssuesApi()
const change = useJiraIssuesChange(answer => emit('changed', answer))
const { saving, failure } = change

// What a `status_unreachable` refusal said the issue can reach now, offered until the detail brings its next answer.
const refreshed = ref<JiraStatus[] | null>(null)
watch(() => props.reachableStatuses, () => {
  refreshed.value = null
})
const offered = computed(() => refreshed.value ?? props.reachableStatuses)

async function move(status: JiraStatus) {
  const { key } = props.issue
  const landed = await change.run(`Couldn't move ${key} to ${status.name}`, () => api.move(props.slug, key, { statusId: status.id }))
  if (!landed && failure.value?.reachableStatuses) refreshed.value = failure.value.reachableStatuses
}

const items = computed<DropdownMenuItem[][]>(() => [[
  { type: 'label', label: 'Move to' },
  ...offered.value.map((status): DropdownMenuItem => {
    const statusMeta = jiraIssuesStatusMeta(status.category)
    return {
      label: status.name,
      icon: statusMeta.icon,
      ui: { itemLeadingIcon: statusMeta.class },
      value: status.id,
      onSelect: () => {
        void move(status)
      },
    }
  }),
]])
</script>

<template>
  <div v-if="canWrite" class="flex min-w-0 flex-col items-start gap-2">
    <UDropdownMenu :items="items" :disabled="saving || offered.length === 0" data-testid="jira-issues-detail-status-menu">
      <UButton
        :label="issue.status.name"
        :color="meta.color"
        variant="soft"
        size="xs"
        trailing-icon="i-lucide-chevron-down"
        :loading="saving"
        :disabled="saving || offered.length === 0"
        :title="offered.length === 0 ? 'Jira’s workflow offers no other status from here.' : 'Move to another status'"
        data-testid="jira-issues-detail-status"
      />
    </UDropdownMenu>
    <UAlert
      v-if="failure"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :title="failure.title"
      :description="failure.description"
      close
      class="w-full"
      data-testid="jira-issues-detail-status-error"
      @update:open="change.clearFailure()"
    />
  </div>
  <UBadge v-else :label="issue.status.name" :color="meta.color" variant="subtle" data-testid="jira-issues-detail-status" />
</template>
