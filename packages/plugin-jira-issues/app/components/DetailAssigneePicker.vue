<script setup lang="ts">
import type { JiraIssueChangeResponse, JiraIssueDetail, JiraUser } from '../../src/wire'

// The assignee control, for a person holding `jira-issues.write`: a picker of the assignable people (the list's
// `people`), Assign to me (the list's `me`, the connection's token owner) and Unassign. It is its own component so the
// list is read only when the control is offered: on the issue's own page nothing else reads the list. The picker shows
// the assignee as the detail has it, so a refused change leaves the old one in place with the reason beneath.
const props = defineProps<{
  slug: string
  issue: JiraIssueDetail
}>()

/** The assign route's answer, which the detail takes in (and patches the list's entry from). */
const emit = defineEmits<{ changed: [change: JiraIssueChangeResponse] }>()

const peopleList = useJiraIssuesList(props.slug)
const people = computed<JiraUser[]>(() => peopleList.list.value?.people ?? [])
const me = computed<JiraUser | null>(() => peopleList.list.value?.me ?? null)
const peopleError = computed(() => (peopleList.list.value ? null : peopleList.error.value))

const api = useJiraIssuesApi()
const change = useJiraIssuesChange(answer => emit('changed', answer))
const { saving, failure } = change

const items = computed(() => jiraIssuesAssigneeItems(people.value, props.issue.assignee, me.value))
const isMine = computed(() => jiraIssuesIsMe(props.issue.assignee, me.value))
const shownAvatar = computed(() => (props.issue.assignee
  ? { ...(props.issue.assignee.avatarUrl ? { src: props.issue.assignee.avatarUrl } : {}), alt: props.issue.assignee.displayName }
  : undefined))

function assign(accountId: string | null) {
  const { key, assignee } = props.issue
  if ((assignee?.accountId ?? null) === accountId) return
  const person = accountId === null ? null : (people.value.find(candidate => candidate.accountId === accountId) ?? null)
  const title = accountId === null
    ? `Couldn't unassign ${key}`
    : `Couldn't assign ${key} to ${person?.displayName ?? 'that person'}`
  void change.run(title, () => api.assign(props.slug, key, { accountId }))
}

function assignToMe() {
  if (me.value) assign(me.value.accountId)
}

function select(value: string | null | undefined) {
  assign(jiraIssuesAssigneeFromSelection(value))
}
</script>

<template>
  <div class="flex min-w-0 flex-col items-start gap-2" data-testid="jira-issues-detail-assignee" :data-account-id="issue.assignee?.accountId ?? ''">
    <div class="flex w-full min-w-0 flex-wrap items-center gap-2">
      <USelectMenu
        :model-value="issue.assignee?.accountId"
        :items="items"
        value-key="value"
        :avatar="shownAvatar"
        :filter-fields="['label', 'description']"
        :search-input="{ placeholder: 'Find a person' }"
        :loading="saving || peopleList.loading.value"
        :disabled="saving"
        placeholder="Unassigned"
        size="sm"
        class="w-full max-w-xs"
        aria-label="Assignee"
        data-testid="jira-issues-detail-assignee-picker"
        @update:model-value="select"
      />
      <UButton
        v-if="me && !isMine"
        label="Assign to me"
        icon="i-lucide-user-check"
        color="neutral"
        variant="ghost"
        size="xs"
        :disabled="saving"
        data-testid="jira-issues-detail-assign-me"
        @click="assignToMe"
      />
    </div>
    <p v-if="peopleError" class="text-xs text-muted" data-testid="jira-issues-detail-assignee-people-error">
      Couldn't read who can be assigned: {{ jiraIssuesLoadErrorText(peopleError) }}
      <UButton
        label="Try again"
        color="neutral"
        variant="link"
        size="xs"
        class="p-0"
        :loading="peopleList.pending.value"
        @click="peopleList.refresh()"
      />
    </p>
    <UAlert
      v-if="failure"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :title="failure.title"
      :description="failure.description"
      close
      class="w-full"
      data-testid="jira-issues-detail-assignee-error"
      @update:open="change.clearFailure()"
    />
  </div>
</template>
