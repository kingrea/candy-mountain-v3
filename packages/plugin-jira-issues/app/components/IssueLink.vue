<script setup lang="ts">
const props = defineProps<{ issueKey: string }>()

/** A plain click: show the issue where the link is (the slide-over, or the issue's page). */
const emit = defineEmits<{ open: [key: string] }>()

const route = useRoute()
const router = useRouter()

// The project is the route's `[workspace]` parameter; the link's address is the issue's own page, so it can be opened
// in a new tab or copied.
const href = computed(() => {
  const slug = route.params.workspace
  return typeof slug === 'string' ? router.resolve(jiraIssuesPagePath(slug, props.issueKey)).href : undefined
})

function onClick(event: MouseEvent) {
  // Whatever the click, the link handles it, not a row or a group around it.
  event.stopPropagation()
  // A modified click (new tab, new window, download) is the browser's.
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  emit('open', props.issueKey)
}
</script>

<template>
  <a :href="href" @click="onClick"><slot /></a>
</template>
