/**
 * The one way other capabilities get a signed-in Jira client: `JIRA_ACCESS`, bound by this package's definition. Nothing
 * else in the product reads this connection's secrets or builds a client itself, so credentials per person can later be
 * added behind `forProject` alone.
 */
import { createConnectionSecrets, listConnectionUses, type ConnectionDeps, type SecretsReader } from '@crab-shack/platform-daemon'
import type { Actor, ConnectionOwner, WorkspaceConnectionState, WorkspaceLabel } from '@crab-shack/platform-sdk'
import { serviceKey } from '@crab-shack/platform-sdk/daemon'
import type { JiraConnect } from './client'
import { jiraProjectKeys, type jiraConnectionType } from './connection-type'
import { JiraApiError, type JiraRestClient } from './rest-client'
import { JIRA_CONNECTION_TYPE } from './wire'

/**
 * Why a project has no Jira client, in the order they are checked:
 * - `no_connection`: no Jira connection for this project or for the whole instance.
 * - `no_account`: the project names its Jira project keys on the instance's account, and the instance has no Jira connection.
 * - `no_token`: the connection it uses has no API token saved.
 * - `no_project_keys`: it uses the instance's connection, which names no Jira project keys for it.
 * - `not_tested`: what it uses has not been tested since it last changed.
 * - `unhealthy`: what it uses failed its last test; the message carries the test's reason.
 * - `token_unreadable`: the token could not be read, such as when the daemon started without its secrets key.
 * - `invalid_account`: the stored site or email cannot make a client (the client's `invalid_site` or `missing_credentials`).
 */
export const JIRA_NO_ACCESS_REASONS = ['no_connection', 'no_account', 'no_token', 'no_project_keys', 'not_tested', 'unhealthy', 'token_unreadable', 'invalid_account'] as const
export type JiraNoAccessReason = (typeof JIRA_NO_ACCESS_REASONS)[number]

export interface JiraAccessRequest {
  /** The project (the platform's workspace) the request is for. */
  workspaceId: string
  /** The person the request is for. Today the answer does not depend on them: every request uses the connection's one token. */
  person: Pick<Actor, 'id'>
}

/** Which connection the client signs in with; `state` is how the project came to use it. */
export interface JiraAccessConnection {
  id: string
  owner: ConnectionOwner
  state: WorkspaceConnectionState
}

export type JiraProjectAccess =
  | {
    ok: true
    /** Signed in as the connection token's owner, who is 'me'. */
    client: JiraRestClient
    /** The Jira project keys the project looks at: at least one, in the order named, once each. */
    projectKeys: readonly string[]
    connection: JiraAccessConnection
  }
  | {
    ok: false
    reason: JiraNoAccessReason
    /** A sentence a person can act on; the platform's readiness reason where there is one. Never holds a secret. */
    message: string
  }

export interface JiraAccess {
  /** The signed-in client and project keys for a project, or why there is none. Never throws for a missing or broken connection, and never calls Jira. */
  forProject(request: JiraAccessRequest): JiraProjectAccess
}

/** The entry point other capabilities reach through `context.service(JIRA_ACCESS)` once they declare a need for the connection `jira`. */
export const JIRA_ACCESS = serviceKey<JiraAccess>('jira.access')

export interface JiraAccessDeps extends ConnectionDeps {
  secretsReader: SecretsReader
  /** The product's word for a workspace, for the messages. */
  workspaceLabel: WorkspaceLabel
}

export function createJiraAccess(deps: JiraAccessDeps, type: ReturnType<typeof jiraConnectionType>, connect: JiraConnect): JiraAccess {
  const label = deps.workspaceLabel
  const none = (reason: JiraNoAccessReason, message: string): JiraProjectAccess => ({ ok: false, reason, message })

  return {
    forProject({ workspaceId }) {
      const use = listConnectionUses(deps, { workspaceId, typeId: JIRA_CONNECTION_TYPE }, label)[0]
      const connection = use?.connection
      const why = use?.reason ?? `No ${type.name} connection is set up for this ${label.singular} or for the whole instance.`
      if (!use || !connection) return none(use?.target ? 'no_account' : 'no_connection', why)
      if (connection.secrets.token !== 'set') return none('no_token', why)
      if (connection.missingTarget.length) return none('no_project_keys', why)
      if (!connection.health) return none('not_tested', why)
      if (!connection.health.healthy) return none('unhealthy', why)

      let token: string | undefined
      try {
        token = createConnectionSecrets(deps.secretsReader, connection.id, type).get('token')
      } catch (error) {
        return none('token_unreadable', `The ${type.name} API token could not be read: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (!token) return none('no_token', `The ${type.name} connection is missing the secret 'token'.`)

      const site = connection.config.site
      const email = connection.config.email
      let client: JiraRestClient
      try {
        client = connect({ site: typeof site === 'string' ? site : '', email: typeof email === 'string' ? email : '', token })
      } catch (error) {
        if (error instanceof JiraApiError) return none('invalid_account', error.message)
        throw error
      }
      const projectKeys = jiraProjectKeys(typeof connection.config.projectKeys === 'string' ? connection.config.projectKeys : undefined)
      if (!projectKeys.length) return none('no_project_keys', `The ${type.name} connection names no Jira project keys for this ${label.singular}.`)
      return { ok: true, client, projectKeys, connection: { id: connection.id, owner: connection.owner, state: connection.state } }
    },
  }
}
