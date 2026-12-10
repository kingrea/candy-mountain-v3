/**
 * What the hosted server `jira` must look like for the session runtime (`@crab-shack/plugin-acp`) to hand it to an agent,
 * checked here against the rules of the installed packages, which this package cannot import: it has no need for them.
 * The launches themselves, for an agent defined in a project and for a thread held for people in Slack, are tested with
 * the real product in `apps/daemon/src/jira-agent-sessions.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { JIRA_ACTION_NAMES, JIRA_ACTIONS } from './actions'
import { JIRA_SESSION_SERVER } from './session-tools'

/**
 * plugin-acp's `assertLaunchMcpServers` (dist/acp/families.js: `MCP_SERVER_NAME`, `MCP_TOOL_NAME`), which every launch
 * runs on every server it is handed. A name outside these refuses the launch itself (`AcpLaunchError`), so one bad name
 * here would stop every Claude Code and Codex session from starting in a project where Jira is ready.
 */
const LAUNCH_SERVER_NAME = /^[a-z][a-z0-9_]{0,47}$/
const LAUNCH_TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/

/**
 * The input names the Claude Code shim reads to title a tool call (`@crab-shack/claude-acp` dist/translator.mjs,
 * `describeToolCall`): with one of them the title is `<tool>: <value>`, without, the tool's bare name. In a read-only
 * conversation nobody can answer a permission request, and plugin-acp (dist/acp/conversation-permissions.js) allows a
 * call once only when its title is exactly a tool the daemon registered, `mcp__jira__<action>`.
 */
const TITLE_SUFFIX_INPUTS = ['command', 'file_path', 'notebook_path', 'pattern']

describe('the jira server as a launch takes it', () => {
  it('has a server name and tool names the session runtime\'s launch accepts', () => {
    expect(JIRA_SESSION_SERVER).toMatch(LAUNCH_SERVER_NAME)
    expect(JIRA_ACTIONS.map(action => action.name)).toEqual([...JIRA_ACTION_NAMES])
    for (const name of JIRA_ACTION_NAMES) expect(name, name).toMatch(LAUNCH_TOOL_NAME)
    expect(new Set(JIRA_ACTION_NAMES).size).toBe(JIRA_ACTION_NAMES.length)
  })

  it('is seen by a model, and listed by an agent definition, under these qualified names', () => {
    // The names the README gives; the session runtime qualifies them the same way for Claude Code and for Codex.
    expect(JIRA_ACTION_NAMES.map(name => `mcp__${JIRA_SESSION_SERVER}__${name}`)).toEqual([
      'mcp__jira__jira_search_issues',
      'mcp__jira__jira_get_issue',
      'mcp__jira__jira_transition_issue',
      'mcp__jira__jira_assign_issue',
      'mcp__jira__jira_add_comment',
    ])
  })

  it('takes no input the Claude Code shim would add to a call\'s title, so a conversation\'s calls are recognised by name', () => {
    for (const action of JIRA_ACTIONS) {
      expect(Object.keys(action.inputSchema.properties).filter(name => TITLE_SUFFIX_INPUTS.includes(name)), action.name).toEqual([])
    }
  })
})
