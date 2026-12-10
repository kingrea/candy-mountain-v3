import type { ConnectionConfigOf } from '@crab-shack/platform-sdk'
import { defineConnectionType } from '@crab-shack/platform-sdk/daemon'
import { defaultJiraConnect, type JiraConnect } from './client'
import { JiraApiError, type JiraProject, type JiraRestClient, type JiraUser } from './rest-client'
import { JIRA_CONNECTION_TYPE } from './wire'

/** A Jira Cloud site's own https address, path-free; not Atlassian's API gateway, which this connection does not use. */
const SITE_PATTERN = '(?!(https://)?api\\.atlassian\\.com/?$)(https://)?[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+/?'
const EMAIL_PATTERN = '[^\\s@]+@[^\\s@]+\\.[^\\s@]+'
/** One or more Jira project keys, as Jira writes them, separated by commas or spaces. */
const PROJECT_KEYS_PATTERN = '[A-Z][A-Z0-9_]*([\\s,]+[A-Z][A-Z0-9_]*)*'

/** The Jira project keys a `projectKeys` value names, in order and once each; none for an absent value. */
export function jiraProjectKeys(value: string | undefined): string[] {
  return [...new Set((value ?? '').split(/[\s,]+/).filter(key => key !== ''))]
}

export function jiraConnectionType(connect: JiraConnect = defaultJiraConnect) {
  return defineConnectionType({
    id: JIRA_CONNECTION_TYPE,
    name: 'Jira',
    description: 'Jira Cloud, signed in with one person\'s API token; everything written to Jira appears there as that person.',
    reach: [
      'Read who the API token signs in as.',
      'Read the named Jira projects.',
      'Read issues and their comments, the people who can be assigned them and the statuses they can move to.',
      'Move issues to another status, assign or unassign them, and add comments, as the token\'s owner.',
    ],
    owners: ['workspace', 'instance'],
    onePerOwner: true,
    configFields: [
      { kind: 'string', name: 'site', label: 'Site', description: 'The Jira Cloud site\'s own address.', required: true, placeholder: 'https://acme.atlassian.net', pattern: SITE_PATTERN },
      { kind: 'string', name: 'email', label: 'Email', description: 'The email of the Atlassian account the API token belongs to.', required: true, placeholder: 'ada@example.com', pattern: EMAIL_PATTERN },
      {
        kind: 'string',
        name: 'projectKeys',
        label: 'Jira project keys',
        description: 'The keys of the Jira projects this project looks at, in capitals as Jira shows them, separated by commas.',
        required: true,
        placeholder: 'ABC, DEF',
        pattern: PROJECT_KEYS_PATTERN,
        part: 'target',
      },
    ],
    targetName: 'Jira projects',
    secretFields: [
      { name: 'token', label: 'API token', description: 'A classic API token of that account, made at id.atlassian.com under Security, API tokens. Scoped tokens are not supported.', required: true },
    ],
    async healthCheck({ config, secrets, signal }) {
      const token = secrets.get('token')
      if (!token) return { healthy: false, reason: 'No Jira API token is set.' }
      let client: JiraRestClient
      let me: JiraUser
      try {
        client = connect({ site: config.site, email: config.email, token })
        me = await client.myself({ signal })
      } catch (error) {
        // A JiraApiError's message is written for a person and never holds the token; anything else (an abort) is the platform's.
        if (error instanceof JiraApiError) return { healthy: false, reason: error.message }
        throw error
      }
      const signedIn = `Signed in to ${client.site} as ${personOf(me)}`
      // The instance's connection may name no project keys, and is then checked as an account alone.
      const keys = jiraProjectKeys(config.projectKeys)
      if (!keys.length) return { healthy: true, detail: `${signedIn}. No Jira project keys are named here, so none was read.` }

      const read = await Promise.all(keys.map(key => client.project(key, { signal }).then(
        (project): ProjectRead => ({ key, project }),
        (error: unknown): ProjectRead => {
          if (error instanceof JiraApiError) return { key, error }
          throw error
        },
      )))
      const readable = read.flatMap(one => ('project' in one ? [one.project] : []))
      const unreadable = read.flatMap(one => ('error' in one ? [one] : []))
      const canRead = readable.length ? ` and can read ${listed(readable.map(projectName))}` : ''
      if (!unreadable.length) return { healthy: true, detail: `${signedIn}${canRead}.` }
      return {
        healthy: false,
        reason: `${signedIn}${canRead}, but cannot read ${listed(unreadable.map(one => one.key))}. ${unreadable.map(one => one.error.message).join(' ')}`,
      }
    },
  })
}

type ProjectRead = { key: string, project: JiraProject } | { key: string, error: JiraApiError }

const personOf = (user: JiraUser) => (user.emailAddress ? `${user.displayName} (${user.emailAddress})` : user.displayName)
const projectName = (project: JiraProject) => `${project.key} (${project.name})`
const listed = (items: readonly string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0] ?? '')

/** What a stored Jira connection holds; the instance's may leave `projectKeys` out. */
export type JiraConfig = ConnectionConfigOf<ReturnType<typeof jiraConnectionType>['configFields']>
