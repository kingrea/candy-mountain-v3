import { JIRA_ACCESS, type JiraSiteFieldMemory } from '@candy-mountain/connection-jira'
import { THREAD_SESSIONS } from '@crab-shack/platform-daemon'
import { defineCapabilityDefinition, type CapabilityDefinition } from '@crab-shack/platform-sdk/daemon'
import { createJiraActionRunner } from './action-runner'
import { jiraAssistantTools } from './assistant-tools'
import type { JiraIssueListCacheOptions } from './list-cache'
import { jiraIssuesPlugin } from './manifest'
import { jiraIssuesRoutes } from './routes'
import { createJiraIssuesService } from './service'
import { createJiraSessionInstructions, JIRA_SESSION_RUNTIME, JIRA_SESSION_RUNTIME_PLUGIN } from './session-instructions'
import { createJiraSessionTools } from './session-tools'

export interface JiraIssuesOptions {
  /** The issue list cache's lifetime and clock; about 30 seconds of `Date.now` by default. Tests pass a clock they move. */
  listCache?: JiraIssueListCacheOptions
  /** Where the sites' sprint and story-point fields are remembered; the connection package's process-wide memory by default. */
  fieldMemory?: JiraSiteFieldMemory
  /**
   * The web app's origin, such as `https://candy.example.com`, for the Candy Mountain links the agent actions answer.
   * Without it they are the web app's own routes (`/p/<project>/jira-issues/<KEY>`), which work inside the web app only:
   * no use to a Claude Code or Codex session, or to anyone its answer is passed on to. Candy Mountain's daemon passes the
   * origin the platform reads from `CRAB_WEB_URL`.
   */
  webUrl?: string
}

// No schema: the product keeps no copy of Jira issues, so the plugin owns no tables.
export function jiraIssuesDefinition({ webUrl, ...serviceOptions }: JiraIssuesOptions = {}): CapabilityDefinition {
  return defineCapabilityDefinition({
    id: jiraIssuesPlugin.id,
    package: '@candy-mountain/plugin-jira-issues',
    sdkMajor: 0,
    manifest: jiraIssuesPlugin,
    start(context) {
      const { service } = context
      // The required Jira connection need makes @candy-mountain/connection-jira's definition this one's provider.
      const issues = createJiraIssuesService({ access: service(JIRA_ACCESS), ...serviceOptions })
      // The agent actions (src/actions.ts), run for whichever surface offers them: the built-in assistant, and Claude
      // Code and Codex sessions through the platform's agent MCP host.
      const actions = createJiraActionRunner(context, issues, { webUrl })
      const sessionTools = createJiraSessionTools(context, actions)
      // The session runtime is an optional need: in a product without it there is nothing to tell, and nothing else changes.
      context.needs.service('plugin', JIRA_SESSION_RUNTIME_PLUGIN, JIRA_SESSION_RUNTIME)?.registerInstructions(createJiraSessionInstructions({
        sessions: service(THREAD_SESSIONS),
        tools: sessionTools,
        service: issues,
        workspaceLabel: context.workspaceLabel,
        productName: context.productName,
      }))
      return {
        workspaceRoutes: [jiraIssuesRoutes(issues)],
        platformAgentTools: jiraAssistantTools(actions, service(THREAD_SESSIONS)),
        mcpServers: [sessionTools.server],
      }
    },
  })
}
