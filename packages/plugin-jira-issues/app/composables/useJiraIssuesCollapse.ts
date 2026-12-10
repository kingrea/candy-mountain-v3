/**
 * Which of the list's groups are collapsed, by group key, per project. Kept in useState, so it outlives a re-read, a
 * change of grouping and a trip to another page of the project and back (not a reload of the browser tab).
 */
export function useJiraIssuesCollapse(slug: string) {
  const collapsed = useState<string[]>(`jira-issues:collapsed:${slug}`, () => [])
  const collapsedKeys = computed<ReadonlySet<string>>(() => new Set(collapsed.value))

  function setCollapsed(key: string, value: boolean) {
    if (value === collapsedKeys.value.has(key)) return
    collapsed.value = value ? [...collapsed.value, key] : collapsed.value.filter(current => current !== key)
  }

  return { collapsedKeys, setCollapsed }
}
