import { bindService, defineCapabilityDefinition, type CapabilityDefinition } from '@crab-shack/platform-sdk/daemon'
import { createJiraAccess, JIRA_ACCESS } from './access'
import { defaultJiraConnect, type JiraConnect } from './client'
import { jiraConnectionType } from './connection-type'
import { JIRA_CONNECTION_TYPE } from './wire'

export interface JiraOptions {
  /** Opens every client, the health check's and `JIRA_ACCESS`'s; tests pass one over a fake Jira. */
  connect?: JiraConnect
}

/** No manifest, so nothing to grant; plugins that need the connection require its connection type and reach Jira through `JIRA_ACCESS`. */
export function jiraDefinition({ connect = defaultJiraConnect }: JiraOptions = {}): CapabilityDefinition {
  const connectionType = jiraConnectionType(connect)
  return defineCapabilityDefinition({
    id: JIRA_CONNECTION_TYPE,
    package: '@candy-mountain/connection-jira',
    sdkMajor: 0,
    settings: {},
    connectionTypes: [connectionType],
    provides: [JIRA_ACCESS],
    start({ db, connectionTypes, secrets, workspaceLabel }) {
      const access = createJiraAccess({ db, connectionTypes, secrets: secrets.writeOnly, secretsReader: secrets, workspaceLabel }, connectionType, connect)
      return { services: [bindService(JIRA_ACCESS, access)] }
    },
  })
}
