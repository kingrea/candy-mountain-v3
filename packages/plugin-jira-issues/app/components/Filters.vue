<script setup lang="ts">
const props = defineProps<{ slug: string }>()

const { list } = useJiraIssuesList(props.slug)
const me = computed(() => list.value?.me ?? null)
const { search, people, showDone, peopleChosen, setPerson, justMe, everyone } = useJiraIssuesFilters(props.slug, me)

const options = computed(() => (list.value ? jiraIssuesPersonOptions(list.value.people, list.value.me) : []))
// Before the list (and so `me`) is read, an unchanged filter still means just me.
const peopleLabel = computed(() => (peopleChosen.value || me.value ? jiraIssuesPeopleLabel(people.value, me.value, options.value) : 'Me'))

/** Narrows the people menu, which lists everyone who can be assigned an issue. */
const personQuery = ref('')
const shownOptions = computed(() => {
  const query = personQuery.value.trim().toLowerCase()
  const shown = query ? options.value.filter(option => option.label.toLowerCase().includes(query)) : options.value
  // Each checkbox binds `chosen` with v-model: whether the person is among those shown, and choosing or not.
  return shown.map(option => ({
    ...option,
    get chosen() {
      return people.value.includes(option.value)
    },
    set chosen(value: boolean | 'indeterminate') {
      setPerson(option.value, value === true)
    },
  }))
})
</script>

<template>
  <div class="flex flex-wrap items-center gap-3" data-testid="jira-issues-filters">
    <UInput
      v-model="search"
      icon="i-lucide-search"
      placeholder="Search key or summary"
      aria-label="Search the Jira issues by key or summary"
      size="sm"
      class="w-full sm:w-64"
      data-testid="jira-issues-search"
    >
      <template v-if="search" #trailing>
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="link"
          size="sm"
          aria-label="Clear the search"
          data-testid="jira-issues-search-clear"
          @click="search = ''"
        />
      </template>
    </UInput>

    <UPopover :content="{ align: 'start' }">
      <UButton
        :label="peopleLabel"
        icon="i-lucide-users"
        trailing-icon="i-lucide-chevron-down"
        color="neutral"
        variant="outline"
        size="sm"
        :disabled="!list"
        :aria-label="`Show issues assigned to: ${peopleLabel}`"
        data-testid="jira-issues-people"
      />
      <template #content>
        <div class="flex w-72 flex-col gap-2 p-2" data-testid="jira-issues-people-menu">
          <UInput
            v-if="options.length > 8"
            v-model="personQuery"
            icon="i-lucide-search"
            placeholder="Find a person"
            aria-label="Find a person"
            size="sm"
            data-testid="jira-issues-people-query"
          />
          <div class="flex max-h-72 flex-col gap-2 overflow-y-auto px-1">
            <UCheckbox
              v-for="option in shownOptions"
              :key="option.value"
              v-model="option.chosen"
              :label="option.label"
              :data-person="option.value"
              data-testid="jira-issues-person"
            />
            <p v-if="shownOptions.length === 0" class="text-sm text-muted">
              Nobody by that name.
            </p>
          </div>
          <div class="flex items-center gap-2 border-t border-default pt-2">
            <UButton label="Just me" color="neutral" variant="ghost" size="xs" data-testid="jira-issues-people-me" @click="justMe()" />
            <UButton label="Everyone" color="neutral" variant="ghost" size="xs" data-testid="jira-issues-people-everyone" @click="everyone()" />
          </div>
        </div>
      </template>
    </UPopover>

    <USwitch v-model="showDone" label="Show done" size="sm" data-testid="jira-issues-show-done" />
  </div>
</template>
