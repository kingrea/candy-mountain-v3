/**
 * Runs a Jira action for one person in one project, for any surface that offers the actions to an agent: checks the
 * person's grant for that action through the platform's gate (again on every call, so a grant withdrawn or a Jira
 * connection gone unhealthy since the tools were listed is caught), builds the action's context and answers its
 * outcome. A surface says who the call is for and whether a person is asking, and turns the outcome into its own answer.
 */
import { gateTool, holdsGrantIn, resolvePluginAccess, type RegistryDeps } from '@crab-shack/platform-daemon'
import type { Actor, Workspace } from '@crab-shack/platform-sdk'
import type { CapabilityContext } from '@crab-shack/platform-sdk/daemon'
import { JIRA_ACTION_OUTSIDE_CONVERSATION, jiraActionDescription, type JiraAction, type JiraActionData, type JiraActionName, type JiraActionOutcome, type JiraActionTurn } from './actions'
import { jiraIssuesPlugin } from './manifest'
import type { JiraIssuesService } from './service'
import { jiraIssueViewRoute } from './wire'

/** Who a call is for, as the surface has established it. */
export interface JiraActionCall {
  /** The person the agent acts for: whose grants decide, and whom the Jira access is asked for. */
  actor: Actor
  /** The project the agent works in. */
  workspace: Workspace
  /** Whether a person is asking right now (see JiraActionTurn); asked only by the writing actions. */
  turn(): JiraActionTurn
  /** Stops the action when it aborts. */
  signal?: AbortSignal
  /**
   * Set when the conversation is held by another surface for people outside the product (a Slack thread): whoever asks
   * there is no product account, so `actor` stands for them and holds no grant. Such a call is allowed while the plugin
   * is enabled and ready in the project, whatever tool the action needs, and is never a person's turn: a writing action
   * is refused with JIRA_ACTION_OUTSIDE_CONVERSATION whatever `turn` answers. Who may ask there is the holding surface's
   * to decide.
   */
  outside?: true
}

/** Who a call is for, without the turn: what `allowed` and `describe` ask. */
export type JiraActionCaller = Pick<JiraActionCall, 'actor' | 'workspace' | 'outside'>

export interface JiraActionRunner {
  /**
   * The action's outcome for the call. Refused with the gate's own code and reason (`not_granted`, `not_ready`,
   * `not_enabled`, `plugin_unknown`) when the actor does not hold `action.tool` in the workspace or the plugin is not
   * ready there; nothing of the action runs then. An `outside` call is held to the plugin's readiness alone, and its
   * writing actions to no turn (see JiraActionCall). Never throws.
   */
  run<Name extends JiraActionName>(action: JiraAction<Name>, input: Record<string, unknown>, call: JiraActionCall): Promise<JiraActionOutcome<JiraActionData[Name]>>
  /** Whether the actor may be offered the action in the workspace now: the same check `run` makes. */
  allowed(action: Pick<JiraAction, 'tool'>, call: JiraActionCaller): boolean
  /** The action's description for the workspace, naming the Jira projects it looks at. */
  describe(action: Pick<JiraAction, 'description'>, call: JiraActionCaller): string
  /** The address of an issue's page in Candy Mountain, as every result carries it. */
  pageUrl(workspace: Pick<Workspace, 'slug'>, issueKey: string): string
}

export interface JiraActionRunnerOptions {
  /**
   * The web app's origin, such as `https://candy.example.com`, put in front of every Candy Mountain link so it works
   * outside the web app. Without it the links are the web app's own routes (`/p/<project>/jira-issues/<KEY>`), which is
   * what a conversation inside the web app needs.
   */
  webUrl?: string
}

/** What the runner takes from the definition's start context. */
export type JiraActionRunnerContext = Pick<CapabilityContext, 'db' | 'paths' | 'secrets' | 'capabilities' | 'modules' | 'connectionTypes' | 'workspaceFacts' | 'workspaceAgents' | 'workspaceLabel' | 'workspaceUrlPrefix' | 'productName'>

export function createJiraActionRunner(context: JiraActionRunnerContext, service: JiraIssuesService, { webUrl }: JiraActionRunnerOptions = {}): JiraActionRunner {
  // The gate reads connections' health, never their secrets.
  const access: RegistryDeps = { ...context, secrets: context.secrets.writeOnly }
  const origin = webUrl?.trim().replace(/\/+$/, '') ?? ''

  /** For a conversation held for people outside the product: no grant can reach them, so only the plugin's own state in the workspace is asked. */
  const gateOutside = ({ actor, workspace }: JiraActionCaller) => {
    const { plugin, enabled, reasons } = resolvePluginAccess(access, actor, workspace, jiraIssuesPlugin.id)
    const here = `this ${context.workspaceLabel.singular}`
    if (!plugin) return { allowed: false, code: 'plugin_unknown', reason: `Jira is not part of ${context.productName}.` } as const
    if (!enabled) return { allowed: false, code: 'not_enabled', reason: `Jira is not enabled in ${here}.` } as const
    // Why it is not ready names the connection's state, which the platform tells an admin alone.
    if (reasons.length) return { allowed: false, code: 'not_ready', reason: `Jira is not ready in ${here}.` } as const
    return { allowed: true } as const
  }
  const gate = (action: Pick<JiraAction, 'tool'>, call: JiraActionCaller) => {
    if (call.outside) return gateOutside(call)
    const { actor, workspace } = call
    // A person no grant reaches in the workspace cannot see the workspace at all, which the plugin's own gate does not ask.
    if (!holdsGrantIn(context.db, actor, workspace)) {
      return { allowed: false, code: 'not_granted', reason: `You cannot use Jira in this ${context.workspaceLabel.singular}.` } as const
    }
    return gateTool(access, actor, workspace, jiraIssuesPlugin.id, action.tool)
  }
  const pageUrl = (workspace: Pick<Workspace, 'slug'>, issueKey: string) => `${origin}${jiraIssueViewRoute(context.workspaceUrlPrefix, workspace.slug, issueKey)}`
  const projectOf = ({ actor, workspace }: JiraActionCaller) => ({ workspaceId: workspace.id, person: actor })
  const outsideTurn = (): JiraActionTurn => ({ person: false, reason: JIRA_ACTION_OUTSIDE_CONVERSATION })

  return {
    async run(action, input, call) {
      try {
        const granted = gate(action, call)
        if (!granted.allowed) return { refused: true, code: granted.code, reason: granted.reason }
        return await action.execute(input, { service, project: projectOf(call), pageUrl: key => pageUrl(call.workspace, key), turn: call.outside ? outsideTurn : call.turn, signal: call.signal })
      }
      catch (error) {
        return { refused: true, code: 'failed', reason: `${action.name} could not be started: ${error instanceof Error ? error.message : String(error)}` }
      }
    },
    allowed: (action, call) => {
      try {
        return gate(action, call).allowed
      }
      catch {
        return false
      }
    },
    describe: (action, call) => jiraActionDescription(action, { service, project: projectOf(call) }),
    pageUrl,
  }
}
