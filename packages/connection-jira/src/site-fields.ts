/**
 * The sprint and story-point fields of a Jira site. Both are custom fields whose id (`customfield_10020` and so on) differs
 * on every site, and a site may have neither, so they are discovered from the site's field list once and remembered per site.
 */
import { objectOf, stringOf, untilAborted } from './jira-json'
import { JiraApiError, type JiraCallOptions, type JiraRestClient } from './rest-client'

/** The custom-field ids that hold an issue's sprints and its story points on one site; empty when the site has none. */
export interface JiraSiteFields {
  /** Fields of Jira Software's sprint type; nearly always one. */
  sprint: readonly string[]
  /**
   * Number fields holding story points, in the order they are read: Jira's own estimate field first, then fields named
   * "Story Points" (company-managed projects) or "Story point estimate" (team-managed projects). A site often has both kinds;
   * an issue's story points are the first of them that has a value.
   */
  storyPoints: readonly string[]
}

/** Remembers each site's fields, so the field list is read once per site rather than once per request. */
export interface JiraSiteFieldMemory {
  /** The client's site's fields: discovered on first use, then remembered. A failed discovery is not remembered. */
  fieldsOf(client: JiraRestClient, options?: JiraCallOptions): Promise<JiraSiteFields>
  /** Forgets one site (by its normalised origin, `client.site`), or every site. */
  forget(site?: string): void
}

/** Jira Software's sprint field type. */
export const JIRA_SPRINT_FIELD_TYPE = 'com.pyxis.greenhopper.jira:gh-sprint'
/** Jira Software's story-point estimate field type (team-managed projects' "Story point estimate"). */
export const JIRA_STORY_POINTS_FIELD_TYPE = 'com.pyxis.greenhopper.jira:jsw-story-points'
const STORY_POINT_NAMES = new Set(['story points', 'story point estimate'])

/** Reads the site's field list once (GET /rest/api/3/field) and picks out the sprint and story-point fields. Not remembered. */
export async function discoverJiraSiteFields(client: JiraRestClient, { signal }: JiraCallOptions = {}): Promise<JiraSiteFields> {
  const subject = 'the site\'s fields'
  const raw = await client.request<unknown>('/rest/api/3/field', { signal, subject })
  if (!Array.isArray(raw)) throw new JiraApiError('invalid_response', `Jira at ${client.site} sent no field list for ${subject} (check that the site is a Jira Cloud site).`)

  const sprint: string[] = []
  const typed: string[] = []
  const named: string[] = []
  for (const one of raw) {
    const field = objectOf(one)
    const id = stringOf(field?.id)
    if (!field || !id) continue
    const schema = objectOf(field.schema)
    const custom = stringOf(schema?.custom)
    if (custom === JIRA_SPRINT_FIELD_TYPE) sprint.push(id)
    else if (custom === JIRA_STORY_POINTS_FIELD_TYPE) typed.push(id)
    else if (schema?.type === 'number' && STORY_POINT_NAMES.has((stringOf(field.name) ?? '').trim().toLowerCase())) named.push(id)
  }
  return { sprint, storyPoints: [...new Set([...typed, ...named])] }
}

/** A memory of its own; tests and anything that must not share the process-wide one create one. */
export function createJiraSiteFieldMemory(discover: typeof discoverJiraSiteFields = discoverJiraSiteFields): JiraSiteFieldMemory {
  const known = new Map<string, Promise<JiraSiteFields>>()
  return {
    fieldsOf(client, { signal } = {}) {
      let fields = known.get(client.site)
      if (!fields) {
        // The discovery is shared by every caller for the site, so it runs without any one caller's signal; each caller
        // stops waiting when its own signal aborts.
        const discovery = discover(client)
        fields = discovery
        known.set(client.site, discovery)
        discovery.catch(() => {
          if (known.get(client.site) === discovery) known.delete(client.site)
        })
      }
      return untilAborted(fields, signal)
    },
    forget(site) {
      if (site === undefined) known.clear()
      else known.delete(site)
    },
  }
}

/** The process-wide memory the read operations use unless given another. */
export const jiraSiteFieldMemory: JiraSiteFieldMemory = createJiraSiteFieldMemory()
