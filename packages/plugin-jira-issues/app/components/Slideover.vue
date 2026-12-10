<script setup lang="ts">
const props = defineProps<{ slug: string }>()

const { issueKey, open: show, close } = useJiraIssuesSlideover()
const summary = ref<string | null>(null)
const body = useTemplateRef<HTMLElement>('body')

watch(issueKey, () => {
  summary.value = null
  body.value?.scrollTo({ top: 0 })
})

const open = computed({
  get: () => issueKey.value !== null,
  set: (value) => {
    if (!value) void close()
  },
})

const pagePath = computed(() => (issueKey.value ? jiraIssuesPagePath(props.slug, issueKey.value) : undefined))

// Escape inside a text field should leave that field, not dismiss the whole slide-over.
function onEscapeKeyDown(event: KeyboardEvent) {
  const target = event.target
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) event.preventDefault()
}
</script>

<template>
  <USlideover
    v-model:open="open"
    :title="summary ?? issueKey ?? 'Jira issue'"
    :description="issueKey ?? undefined"
    :content="{ onEscapeKeyDown }"
    :ui="{ content: 'sm:max-w-2xl' }"
    data-testid="jira-issues-slideover"
  >
    <template #content>
      <div
        v-if="issueKey"
        class="flex min-h-(--ui-header-height) items-center gap-1 border-b border-default px-4 sm:px-6"
        data-testid="jira-issues-slideover-header"
      >
        <span class="min-w-0 truncate font-mono text-sm text-highlighted" data-testid="jira-issues-slideover-key">{{ issueKey }}</span>
        <div class="ms-auto flex shrink-0 items-center gap-1">
          <UButton
            :to="pagePath"
            label="Open page"
            icon="i-lucide-maximize-2"
            color="neutral"
            variant="ghost"
            size="sm"
            data-testid="jira-issues-slideover-open-page"
          />
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            aria-label="Close"
            data-testid="jira-issues-slideover-close"
            @click="close()"
          />
        </div>
      </div>

      <div ref="body" class="flex-1 overflow-y-auto p-4 sm:p-6" data-testid="jira-issues-slideover-body">
        <JiraIssuesDetail
          v-if="issueKey"
          :key="issueKey"
          :slug="slug"
          :issue-key="issueKey"
          @open="show"
          @loaded="summary = $event.summary"
        />
      </div>
    </template>
  </USlideover>
</template>
