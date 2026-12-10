import { definePlugin } from '@crab-shack/platform-sdk/daemon'
import { JIRA_CONNECTION, JIRA_ISSUES_COMMENT_TOOL, JIRA_ISSUES_READ_TOOL, JIRA_ISSUES_VIEW, JIRA_ISSUES_VIEW_PATH, JIRA_ISSUES_WRITE_TOOL } from './wire'

export const jiraIssuesPlugin = definePlugin({
  id: 'jira-issues',
  label: 'Jira',
  description: 'The issues of the project\'s Jira projects, read and updated through its Jira connection.',
  views: [{ id: JIRA_ISSUES_VIEW, label: 'Jira', icon: 'i-lucide-ticket', path: JIRA_ISSUES_VIEW_PATH }],
  agents: [],
  jobs: [],
  needs: [
    // Required, so the plugin is ready in a workspace only while the Jira connection it resolves there is healthy.
    { kind: 'connection', id: JIRA_CONNECTION, strength: 'required' },
    // The platform's own session store (always installed, ready wherever it is): the agent tools ask it whether a person's prompt is being answered.
    { kind: 'plugin', id: 'threads', strength: 'required' },
    // Optional: the session runtime that runs Claude Code and Codex sessions, told what agents with the Jira tools should
    // know (src/session-instructions.ts). Without it the plugin works as before; its readiness never depends on it.
    { kind: 'plugin', id: 'acp', strength: 'optional', workspace: false, package: '@crab-shack/plugin-acp' },
  ],
  tools: [
    { id: JIRA_ISSUES_READ_TOOL, kind: 'tool' },
    { id: JIRA_ISSUES_WRITE_TOOL, kind: 'tool' },
    { id: JIRA_ISSUES_COMMENT_TOOL, kind: 'tool' },
  ],
  accessLevels: [
    { name: 'none', label: 'None', description: 'No access to Jira issues.', views: [], chat: false, tools: {} },
    { name: 'read', label: 'Read', description: 'See Jira issues and their comments.', views: [JIRA_ISSUES_VIEW], chat: false, tools: { [JIRA_ISSUES_READ_TOOL]: {} } },
    {
      name: 'write',
      label: 'Write',
      description: 'Also change an issue\'s status and assignee and add comments.',
      views: [JIRA_ISSUES_VIEW],
      chat: false,
      tools: { [JIRA_ISSUES_READ_TOOL]: {}, [JIRA_ISSUES_WRITE_TOOL]: {}, [JIRA_ISSUES_COMMENT_TOOL]: {} },
    },
  ],
})
