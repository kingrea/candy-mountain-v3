import { JIRA_CONNECTION_TYPE } from '../../src/wire'

export default defineNuxtPlugin(() => {
  registerConnectionIcon(JIRA_CONNECTION_TYPE, { name: 'i-lucide-square-kanban' })
})
