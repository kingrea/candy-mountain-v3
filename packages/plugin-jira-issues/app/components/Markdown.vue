<script setup lang="ts">
const props = defineProps<{ source: string }>()

const html = computed(() => jiraIssuesRenderMarkdown(props.source))
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -- jiraIssuesRenderMarkdown escapes raw HTML and refuses unsafe URLs -->
  <div class="jira-issues-markdown text-sm text-default" v-html="html" />
</template>

<style scoped>
.jira-issues-markdown {
  --jira-issues-markdown-highlighted: var(--ui-text-highlighted);
  --jira-issues-markdown-muted: var(--ui-text-muted);
  --jira-issues-markdown-link: var(--ui-primary);
  --jira-issues-markdown-border: var(--ui-border);
  --jira-issues-markdown-quote-border: var(--ui-border-accented);
  --jira-issues-markdown-pre-border: var(--ui-border-muted);
  --jira-issues-markdown-pre-bg: var(--ui-bg-muted);
  --jira-issues-markdown-code-bg: var(--ui-bg-elevated);
  --jira-issues-markdown-table-header-bg: var(--ui-bg-elevated);
  --jira-issues-markdown-radius: var(--ui-radius);
  --jira-issues-markdown-font-mono: var(--font-mono);

  overflow-wrap: anywhere;
  line-height: 1.6;
}

.jira-issues-markdown > :deep(* + *) {
  margin-top: 0.75rem;
}

.jira-issues-markdown :deep(h1),
.jira-issues-markdown :deep(h2),
.jira-issues-markdown :deep(h3),
.jira-issues-markdown :deep(h4),
.jira-issues-markdown :deep(h5),
.jira-issues-markdown :deep(h6) {
  color: var(--jira-issues-markdown-highlighted);
  font-weight: 600;
}

.jira-issues-markdown :deep(h1) {
  font-size: 1.25rem;
}

.jira-issues-markdown :deep(h2) {
  font-size: 1.125rem;
}

.jira-issues-markdown :deep(h3) {
  font-size: 1rem;
}

.jira-issues-markdown :deep(a) {
  color: var(--jira-issues-markdown-link);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.jira-issues-markdown :deep(strong) {
  color: var(--jira-issues-markdown-highlighted);
  font-weight: 600;
}

.jira-issues-markdown :deep(ul) {
  list-style: disc;
  padding-left: 1.25rem;
}

.jira-issues-markdown :deep(ol) {
  list-style: decimal;
  padding-left: 1.25rem;
}

.jira-issues-markdown :deep(li + li),
.jira-issues-markdown :deep(li > ul),
.jira-issues-markdown :deep(li > ol) {
  margin-top: 0.25rem;
}

.jira-issues-markdown :deep(li:has(> input[type='checkbox'])) {
  list-style: none;
}

.jira-issues-markdown :deep(input[type='checkbox']) {
  margin-right: 0.375rem;
}

.jira-issues-markdown :deep(code) {
  font-family: var(--jira-issues-markdown-font-mono);
  font-size: 0.8125rem;
  padding: 0.125rem 0.25rem;
  border-radius: calc(var(--jira-issues-markdown-radius) * 0.75);
  background: var(--jira-issues-markdown-code-bg);
}

.jira-issues-markdown :deep(pre) {
  overflow-x: auto;
  padding: 0.75rem;
  border: 1px solid var(--jira-issues-markdown-pre-border);
  border-radius: var(--jira-issues-markdown-radius);
  background: var(--jira-issues-markdown-pre-bg);
}

.jira-issues-markdown :deep(pre code) {
  padding: 0;
  background: transparent;
}

.jira-issues-markdown :deep(blockquote) {
  padding-left: 0.75rem;
  border-left: 3px solid var(--jira-issues-markdown-quote-border);
  color: var(--jira-issues-markdown-muted);
}

.jira-issues-markdown :deep(hr) {
  border-color: var(--jira-issues-markdown-border);
}

.jira-issues-markdown :deep(table) {
  display: block;
  overflow-x: auto;
  border-collapse: collapse;
}

.jira-issues-markdown :deep(th),
.jira-issues-markdown :deep(td) {
  padding: 0.25rem 0.5rem;
  border: 1px solid var(--jira-issues-markdown-border);
  text-align: left;
}

.jira-issues-markdown :deep(th) {
  background: var(--jira-issues-markdown-table-header-bg);
  font-weight: 600;
}

.jira-issues-markdown :deep(img) {
  max-width: 100%;
}
</style>
