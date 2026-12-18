<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { JiraIssueChangeResponse, JiraIssueDetail, JiraStatus } from '../../src/wire'

// The issue's status: a plain badge, or for a person holding `jira-issues.write` a button showing it that opens the
// statuses the issue can move to now. The button shows the issue's status as the detail has it.
const props = defineProps<{
  slug: string
  issue: JiraIssueDetail
  /** The statuses the issue can move to now, in Jira's workflow order; never the current one. */
  reachableStatuses: JiraStatus[]
  refreshing: boolean
}>()

const emit = defineEmits<{
  /** The move route's answer, which the detail takes in (and patches the list's entry from). */
  changed: [change: JiraIssueChangeResponse]
  statusUnreachable: [reason: string]
}>()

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
const busy = computed(() => saving.value || props.refreshing)

async function move(status: JiraStatus) {
  if (busy.value) return
  const { key } = props.issue
  const landed = await change.run(`Couldn't move ${key} to ${status.name}`, () => api.move(props.slug, key, { statusId: status.id }))
  if (!landed && failure.value?.reachableStatuses) {
    refreshed.value = failure.value.reachableStatuses
    emit('statusUnreachable', failure.value.description)
  }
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
    <UDropdownMenu :items="items" :disabled="busy || offered.length === 0" data-testid="jira-issues-detail-status-menu">
      <UButton
        :label="issue.status.name"
        :color="meta.color"
        variant="soft"
        size="xs"
        trailing-icon="i-lucide-chevron-down"
        :loading="busy"
        :disabled="busy || offered.length === 0"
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
