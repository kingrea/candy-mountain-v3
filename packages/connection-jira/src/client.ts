import { createJiraRestClient, type JiraCredentials, type JiraRestClient } from './rest-client'

/**
 * Opens the signed-in client for one connection's site, email and API token. The connection type's health check and the
 * entry point (`JIRA_ACCESS`) open every client through it; a test passes one over a fake Jira:
 * `credentials => createJiraRestClient(credentials, { fetch: fakeJira().fetch })`.
 * Throws JiraApiError `invalid_site` or `missing_credentials` at once, as `createJiraRestClient` does.
 */
export type JiraConnect = (credentials: JiraCredentials) => JiraRestClient

/** The real Jira over `globalThis.fetch`. */
export const defaultJiraConnect: JiraConnect = credentials => createJiraRestClient(credentials)
