<script setup lang="ts">
const props = defineProps<{
  slug: string
  /** Any grouping's group: the component does not know what the issues are grouped by. */
  group: JiraIssuesListGroup
}>()

const emit = defineEmits<{ open: [key: string] }>()

const collapse = useJiraIssuesCollapse(props.slug)

const open = computed({
  get: () => !collapse.collapsedKeys.value.has(props.group.key),
  set: value => collapse.setCollapsed(props.group.key, !value),
})
const contentId = computed(() => `jira-issues-group-${props.group.key.replaceAll(/[^\w-]/g, '-')}`)
</script>

<template>
  <section
    class="rounded-lg border border-default bg-default py-1"
    data-testid="jira-issues-group"
    :data-group-key="group.key"
  >
    <div
      class="group/header flex min-w-0 cursor-pointer items-center gap-2 px-2 py-1.5"
      data-testid="jira-issues-group-header"
      @click="open = !open"
    >
      <button
        type="button"
        class="flex min-w-0 cursor-pointer items-center gap-2 rounded-md text-left group-hover/header:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
        :aria-expanded="open"
        :aria-controls="contentId"
        data-testid="jira-issues-group-toggle"
        @click.stop="open = !open"
      >
        <UIcon
          name="i-lucide-chevron-right"
          class="size-4 shrink-0 text-muted transition-transform"
          :class="{ 'rotate-90': open }"
        />
        <span class="truncate font-medium text-highlighted" :title="group.title" data-testid="jira-issues-group-title">{{ group.title }}</span>
      </button>
      <span class="shrink-0 text-xs text-muted" data-testid="jira-issues-group-counts">{{ group.openCount }} open / {{ group.totalCount }} total</span>
      <span v-if="group.detail" class="ms-2 hidden shrink-0 text-xs text-muted sm:inline" data-testid="jira-issues-group-detail">{{ group.detail }}</span>
    </div>

    <UCollapsible :id="contentId" v-model:open="open">
      <template #content>
        <div class="flex min-w-0 flex-col pr-2 pb-1 pl-2 sm:pl-6">
          <p v-if="group.issues.length === 0" class="px-2 py-1.5 text-sm text-muted">
            No issues in this group.
          </p>
          <JiraIssuesRow
            v-for="issue in group.issues"
            :key="issue.key"
            :issue="issue"
            @open="key => emit('open', key)"
          />
        </div>
      </template>
    </UCollapsible>
  </section>
</template>
