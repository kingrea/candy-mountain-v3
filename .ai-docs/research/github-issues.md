# GitHub Issues: research for a capability like Jira's

Written 16 December 2026. Background for the plan in `.ai-docs/plans/github-issues/`. It covers how the Jira capability is built, what already exists for GitHub, what GitHub's API offers today, and how each Jira concept maps onto GitHub.

GitHub facts were read on that date from docs.github.com, the GitHub changelog and GitHub's OpenAPI description. No call was made with a real token, so every write, the redirect for a transferred issue and the rate-limit answers are known from documentation only. Facts that could not be confirmed are listed at the end.

## 1. How the Jira capability is built

Candy Mountain installs two packages from the shared capabilities repository. Each package's README describes its behavior.

**The connection `jira`** is the only code that talks to Jira. Candy Mountain installs it from [@crab-shack/connection-jira](https://github.com/crab-shack/capabilities/blob/main/packages/connection-jira/README.md).

- One connection type, held by the instance or by a project, one per owner. Its fields split into an account (site, email, API token) and a target (the Jira project keys). So a project has a Jira connection of its own, or names its keys on the instance's account, or uses the instance's connection as it is.
- A health check that signs in, says who as, and reads each named Jira project.
- `JIRA_ACCESS`, the one service through which a plugin gets a signed-in client for a project, or a reason there is none. Nothing else reads the token.
- A REST client with a closed list of error codes, the token redacted from every message, no retries of its own.
- Read operations (search, one issue, comments, assignable people, reachable statuses) and write operations (move, assign, comment), with shapes that hide Jira's field quirks.
- Conversion between Jira's document format and markdown, both ways.

Tests use the Jira stand-in from `@crab-shack/capabilities-testing`.

**The plugin `jira-issues`** is the page and the agent tools. It keeps no copy of issues and owns no tables. Candy Mountain installs it from [@crab-shack/plugin-jira-issues](https://github.com/crab-shack/capabilities/blob/main/packages/plugin-jira-issues/README.md).

- Manifest: one view (Jira, in the Issues module), three tools (`read`, `write`, `comment`), three access levels (none, read, write). The Jira connection is a required need, so the plugin is ready in a project only while that project's Jira connection is healthy.
- A wire contract shared by the daemon's routes and the web layer: two reads (the list, one issue) and three writes (status, assignee, comment), with one set of error codes.
- A service, free of HTTP, that the routes and the agent tools both call. It confines everything to the project's own Jira projects, caches the list for about 30 seconds, and forgets the cache on every write.
- The page: a toolbar (search, people filter that starts on 'me', Show done, Group by, when it was read, Refresh), the issues in collapsible groups (by sprint, epic, status or assignee), and one issue in a slide-over and at its own address, with status and assignee changed in place and a comment box.
- Five agent actions (search, get, transition, assign, comment), defined once and offered three ways: to the platform's built-in assistant, to Claude Code and Codex sessions as the hosted tool server `jira`, and described to those sessions by a few lines of standing instructions. Writes run only while a signed-in person's own message is being answered. An agent's comment ends with a line saying an agent wrote it.

It was built in four phases: the connection, the read-only page, changes from the page, and the agent tools. Bead `candy-mountain-v3-q92` tracks the move of both packages to the shared capabilities repository.

**The beads Issues plugin** (`@crab-shack/plugin-issues`, shared) is the page the Jira page was modelled on: the same panel, toolbar, groups and slide-over, each plugin with its own components. It has no agent tools and needs a `.beads` directory in a local checkout, so it is never ready for a project whose code is a remote repository.

## 2. What already exists for GitHub

- **No code anywhere calls GitHub's Issues API.** There is no Octokit and no `gh` call in product code, in Candy Mountain, the shared capabilities, the platform or the hubs.
- **The shared `repository` connection already holds a GitHub token.** Its connection type has a host (`github` or `bitbucket`), and as its target one owner and one repository, with a token documented as needing Contents and Pull requests permissions. It has a small GitHub client of its own, not exported, and its operations cover branches, files and pull requests. Its README says further host operations belong on the same operations object.
- **Agent sessions do not inherit GitHub tokens.** The session runtime keeps `GITHUB_TOKEN` and `GH_TOKEN` out of an agent's environment. On a developer's own machine the `gh` command may still be signed in through its own configuration, outside the product's control.
- **Fakes.** The capabilities repository's test package fakes `api.github.com` for the repository connection's tests. It knows nothing about issues.
- **The hubs.** Echelon Hub uses remote repositories only (local folders are switched off) and has no Issues module. Home Hub has no codebase at all. Easycut has no product code yet. A GitHub issues plugin is the first issues page that could work in a hub, because it needs no local checkout.

### Its own connection, or the repository connection?

This is the main design choice. The plan takes a connection of its own, `github`, shaped like Jira's.

| | A `github` connection of its own | Reuse the `repository` connection |
| --- | --- | --- |
| Looks like Jira | Yes: account and target, a health check that names the repositories, one access service. | No: the plugin reads another package's connection and adds its own checks. |
| Which repositories | Any number, and not necessarily where the code lives. | Exactly one: the code's. |
| What "set up" means | A GitHub connection exists for the project. The side bar can follow it. | Every project whose code is on GitHub counts as set up, including those that track work in Jira or beads. |
| The token | A second token, with Issues permission only. | One token, which also pushes code and is handed to the places that run agents. Existing tokens lack the Issues permission, and nothing checks for it. |
| Where work starts | In Candy Mountain, as asked. | In the shared repository connection first. |
| The architecture overview | Two connections reach the same outside service. | One connection serves several plugins, which is the overview's stated ideal. |

The last row is the cost of the choice. The overview says a connection is an outside service and one connection can serve any number of plugins. Read strictly, GitHub is one service. Read as the code has it, `repository` is "where the code is hosted" (GitHub or Bitbucket) rather than "GitHub", and an issue tracker is a different service that happens to share a vendor. Jack confirmed a connection of its own on 16 December 2026.

## 3. What GitHub offers today

### Signing in

- **Personal access tokens** are sent as a bearer token. A fine-grained token needs repository permission Issues (read and write) and Metadata (read). A classic token needs the `repo` scope for private repositories. Both identify their owner through the signed-in user endpoint, so 'me' works as it does for Jira.
- **A fine-grained token covers one owner.** It cannot span repositories under two different users or organisations, cannot reach a repository where its owner is only an outside collaborator, and an organisation may require each token to be approved. Repositories under several owners need a classic token or one connection per owner.
- **A GitHub App** signs in as the app, not a person: its installation token cannot ask who it is, so there is no 'me', and it expires hourly. Its comments would appear under the app's name, which suits agents better than a person's name. It needs an app to be created and installed. Left for later.
- **Headers.** GitHub asks for a client name on every request and an API version. Two versions are supported: `2022-11-28` and `2026-03-10`. The newer one removes the old single `assignee` field, so only the list `assignees` may be relied on.
- **Elsewhere.** GitHub Enterprise Server and GHE.com use the same paths under a different address. Newer issue features arrive later on Server.

### Reading

- **A repository's issues** come from one list call with filters for state, assignee, labels, milestone, type and "updated since", sorted by update time, 100 a page. **Pull requests are in the same list** and are told apart by a `pull_request` key. Paging must follow the "next" link exactly: the list is cursor-paged in practice, page numbers fail on large repositories, and there is no "last" link.
- **One issue** carries: number, title, state (`open` or `closed`), state reason (`completed`, `not_planned`, `duplicate`, `reopened`), author, assignees (up to 10), labels (name and colour), milestone, issue type (name and colour), a summary of its sub-issues, the address of its parent issue when it has one, and its body as markdown. A transferred issue answers with a redirect to its new home; a deleted one answers "gone".
- **Comments** are markdown, listed oldest first, 100 a page.
- **Who can be assigned** is a call per repository, plus a yes-or-no check for one person.
- **Milestones** have a title, a due date, a state and open and closed counts.
- **Issue types** (Task, Bug, Feature and an owner's own, up to 25) exist for organisations and, since November 2026, for personal accounts. A repository-level call lists the ones its issues can use.
- **Sub-issues**: an issue's parent and its sub-issues each have a call. The list of issues gives only the parent's address.
- **Search** is a separate call with GitHub's search syntax (`repo:`, `is:issue`, `assignee:`, `no:assignee`, `in:title`, `type:`, `status:` and more). It answers at most 1000 results and allows 30 searches a minute. Several `repo:` qualifiers are a union in the default mode. In the newer "advanced" mode, which is still opt-in, they must be written with `OR`. Repositories the token cannot see are silently left out.

### Statuses (new, in preview)

Since 23 November 2026 GitHub has **issue statuses** in public preview: Draft, Backlog, Todo, In progress, In review, Done, Not planned, Duplicate. An issue carries a status with a name and a category (`backlog`, `planned`, `started`, `completed`, `not_planned`, `duplicate`). A repository-level call lists the statuses that can be chosen and answers "not found" where the feature is not available. Setting a status also sets open or closed. Assigning a person moves an issue to Todo. This is the closest thing GitHub has to a Jira status, and it is subject to change while in preview.

Without statuses, an issue is only open or closed, with a reason when closed.

### Sprints

GitHub has no sprint on an issue. The two candidates:

- **Milestones**: native, stable, read with the same permission as issues, one per issue, with a due date. No start date and no "active" state.
- **Iterations in a GitHub Project**: a real sprint with start date and length, but a property of the issue's item in one particular project, not of the issue. Reading it means naming a project in the connection, an extra organisation permission (Projects), and it does not work at all for a project owned by a personal account with a fine-grained token. A REST API for Projects exists since September 2025.

The plan uses milestones and leaves Projects out.

### Changing

- **One update call** changes state (with its reason), status, assignees, labels, milestone and type. Separate calls add and remove assignees and add a comment.
- **Silent refusals.** When the token's owner lacks push or triage access, changes to assignees, labels, milestone and type are dropped and the call still succeeds. So a write must read the answer back and compare it with what was asked.
- **No workflow.** Unlike Jira there are no transitions: any status can be set from any other. The Jira plugin's "status unreachable" refusal has no GitHub counterpart.
- **Comment length.** Not documented. The limit reported in GitHub's own error message is 65 536 characters, possibly counted in bytes.

### Limits and failures

- 5000 requests an hour per user, shared by all of that user's tokens. Reading 1000 issues is ten requests per repository. An unchanged answer fetched with its saved tag costs nothing against the limit.
- Content creation (comments included) is limited to roughly 80 a minute and 500 an hour, and GitHub asks for writes to be made one at a time.
- A rate-limit refusal can arrive as 403 or 429. So can a missing permission (403) and an organisation's single sign-on requirement (403 or 404). They are told apart by headers: how long to wait, how much of the limit remains, which permission was needed, where to authorise for single sign-on.
- A private repository the token cannot see answers "not found", as Jira does.
- Listing issues of a repository with issues turned off answers an empty list, not an error. The repository's own record says whether issues are on.

### GitHub's own tool server

GitHub hosts an official tool server for agents with issue tools (list, search, read, write, comment). It is a realistic way to give an agent GitHub in general. It is not a substitute here: it would not confine an agent to the project's repositories, would not apply the product's grants or the rule that a person must be asking, and would not hand back links to the issue's page in the product. The plan keeps actions of the plugin's own, as Jira has.

### Also new in 2026, and left out

Custom issue fields (a Priority field is possible with them), "relates to" links, issue artifacts, suggestions with a rationale, assigning an issue to GitHub's coding agent through the API, and issue dependencies (blocked by, since 2025).

## 4. Jira to GitHub

| Jira | GitHub | Note |
| --- | --- | --- |
| Site, email and API token | A personal access token | One field instead of three. github.com only. |
| Jira project keys (the target) | Repositories, each `owner/name` (the target) | One or more. |
| Issue key `ABC-12` | Repository and number, `owner/name#12` | The number alone is enough when one repository is named. |
| Summary | Title | |
| Status with a category | Issue status where the repository has them, else Open or Closed with its reason | Both fit "a name and a category": to do, in progress, done. |
| Moving through a workflow's transitions | Setting a status, or closing and reopening | No status is ever unreachable. |
| One assignee | Up to ten assignees | The largest difference on the page. |
| Reporter | Author | |
| Issue type with a hierarchy level | Issue type (a name and a colour), often none | |
| Priority | Nothing built in | Labels are what repositories use. Shown instead. |
| Labels (plain text) | Labels with colours | |
| Epic (the parent at epic level) | Parent issue (sub-issues) | Any issue can be a parent. |
| Sprint | Milestone | Has a due date, no start date. |
| Story points | Nothing built in | Left out. |
| Description and comments in Jira's document format | Markdown already | No conversion. Bodies often hold a little HTML. |
| Assignable people of the projects | Assignable people of each repository | |
| JQL | GitHub's search syntax | Confinement needs different rules. |
| Link to the issue in Jira | Link to the issue on GitHub | |
| Nothing | Pull requests, returned among the issues | Shown in a section of their own, read-only, at Jack's request. |

What GitHub's markdown brings that Jira's converted text did not: comments left by issue templates (`<!-- ... -->`), pasted images written as `<img>` tags, collapsible `<details>` blocks, task lists, `@mentions` and `#12` references. Images attached to an issue in a private repository load only for a browser signed in to GitHub.

## 5. What building it takes

- Two new packages in Candy Mountain, made with the platform's generators as the Jira ones were: a connection and a plugin. The connection needs no document conversion, so it is smaller than Jira's.
- Candy Mountain's lists: the product's capabilities, connection types and layers, the Issues module, the daemon's definitions, both apps' dependencies, and the web origin passed to the plugin for the links agents hand out. The daemon refuses to start while these disagree.
- A fake GitHub for tests, covering the issue calls, paging by "next" link, the silent drops and the rate-limit answers.
- The page is a third copy of the same structure (after beads Issues and Jira), with its own components, and a fourth copy of the markdown renderer (after the chat, beads Issues and Jira). Nothing shares them today.
- A real repository and token for the human tests. A fine-grained token on one test repository is enough.

For the move to the shared repository, the Jira move's bead is the checklist: package names under `@crab-shack`, nothing that names Candy Mountain, the product's name taken from the product, the fake in the shared test package, the stand-in distribution answering for the outside service, a changeset and a release, and the ids, routes and tool names unchanged so nothing stored needs migrating. Writing the GitHub packages without Candy Mountain's name from the first day makes that move a copy.

## 6. The side bar

A separate change, filed as `platform-6ha` in the platform's tracker. Today a person who is not an admin already sees no entry for a plugin that is not ready. An admin sees it with a warning triangle, and in local development every request is the admin. Nothing in a manifest, a product or a setting hides an entry. The bead asks for a plugin that was never set up to have no entry for anyone, and for one that was set up and broke to keep its warning.

## Not confirmed

- The comment length limit (65 536, and whether characters or bytes).
- What GitHub answers when the person to assign cannot be assigned: believed to be dropped silently on the add call.
- Whether a personal access token's search must say `is:issue`. Including it always is harmless.
- Whether a fine-grained token with the Issues permission alone is given pull requests in the issue list, or needs the Pull requests permission too.
- That the issue list pages by cursor: observed, not documented for that call. Following the "next" link is safe either way.
- That listing a repository with issues turned off answers an empty list: seen on one repository.
- Everything about issue statuses is preview and may change.

## Sources

- Issues: <https://docs.github.com/en/rest/issues/issues>, comments <https://docs.github.com/en/rest/issues/comments>, assignees <https://docs.github.com/en/rest/issues/assignees>, milestones <https://docs.github.com/en/rest/issues/milestones>, sub-issues <https://docs.github.com/en/rest/issues/sub-issues>
- Issue types: <https://docs.github.com/en/rest/repos/issue-types>
- Statuses: <https://docs.github.com/en/rest/repos/planning-statuses>, <https://github.blog/changelog/2026-11-23-issue-statuses-and-repository-boards-are-in-public-preview/>
- Search: <https://docs.github.com/en/rest/search/search#search-issues-and-pull-requests>, <https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests>
- Tokens: <https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens>, <https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens>
- API versions: <https://docs.github.com/en/rest/about-the-rest-api/api-versions>, <https://github.blog/changelog/2026-03-12-rest-api-version-2026-03-10-is-now-available/>
- Paging, limits and failures: <https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api>, <https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api>, <https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api>
- Projects: <https://docs.github.com/en/rest/projects/items>, <https://github.blog/changelog/2025-09-11-a-rest-api-for-github-projects-sub-issues-improvements-and-more/>
- GitHub's tool server: <https://github.com/github/github-mcp-server>
