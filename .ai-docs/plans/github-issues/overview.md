# GitHub issues: overview

## Goal

A Candy Mountain project can be connected to GitHub, so the issues of its GitHub repositories are seen and worked beside the project's code, and the agents in the product can read those issues, hand out links to them, and change status, assignees and comments when a person asks.

It works and looks like the Jira capability, which is the model throughout: a connection that holds the credentials and makes every call to the outside service, and a plugin with a page in the Issues module and tools for agents, one set of operations under both. A person who knows the Jira page should find nothing surprising on the GitHub page.

Why: some projects track their work in GitHub issues and have neither Jira nor beads. They have no issues page today. And the beads Issues plugin needs a local checkout, so a hub whose code lives in remote repositories has no issues page at all; a GitHub issues plugin is the first that could work there.

Background, with the GitHub facts and their sources: `.ai-docs/research/github-issues.md`.

## Explicit requirements

These are constraints from Jack, not choices to revisit.

- GitHub issues is built the way Jira is and looks very similar to it.
- It is built in Candy Mountain first, as packages of Candy Mountain's own.
- The last phase moves it to the shared capabilities repository, so Jack's other hubs can install it.

## Decisions

Each is the default this plan is written to. Jack confirmed the first on 16 December 2026 and asked for the pull request section the same day.

| Decision | Default | Why |
| --- | --- | --- |
| Where the credentials live | A connection of its own, `github`, shaped like Jira's: a token as the account, and one or more repositories as the target, held by the instance or by a project. It does not reuse the `repository` connection, which already holds a GitHub token for a project's code. | The repository connection names exactly one repository, the code's, and issues may live elsewhere or in several. A project whose code is on GitHub may track its work in Jira or beads, so "has a repository" cannot mean "GitHub issues is set up", and the side bar is meant to follow what is set up. Its token pushes code and is handed to the places agents run; issue rights should not ride on it. The cost is a second token for the same vendor, which sits uneasily with the architecture overview's "one connection can serve any number of plugins". This plan reads the repository connection as "where the code is hosted" and an issue tracker as a different service. |
| How it signs in | One person's personal access token, fine-grained or classic. github.com only. That person is 'me', and everything written to GitHub appears under their name. | The same model as Jira's API token, so the page's 'me', the note beside the comment box and the line on an agent's comment all carry over. A GitHub App has no 'me' and needs an app created and installed. |
| What an issue's status is | A name and a category (to do, in progress, done), as in Jira. Where the repository has GitHub's issue statuses (in public preview since November 2026), the status is GitHub's. Everywhere else it is Open, or Closed with its reason (completed, not planned, duplicate). | It keeps the status badge, the Status grouping and Show done identical to Jira's, and gives real "in progress" where GitHub offers it. The preview may change, so every part that uses it must fall back to open and closed without failing. |
| What stands in for a sprint | The milestone. | It is the only built-in, stable grouping with a date, and needs no extra permission. Iterations live in GitHub Projects, which belong to a project board rather than the issue, need an organisation permission, and do not work for personal accounts with a fine-grained token. |
| What stands in for an epic | The parent issue (GitHub's sub-issues). | The same idea: an issue that holds others. |
| Priority and story points | Left out. Labels are shown instead, with their colours. | GitHub has neither built in. |
| Several assignees | An issue shows all of its assignees. Assigning adds a person and unassigning removes one. | GitHub allows up to ten. Jira's single assignee does not fit, and replacing the whole set on each change would drop people by accident. |
| Pull requests | Kept out of the issues and shown in a section of their own on the page, after the issue groups, whichever grouping is chosen. A pull request can be opened and read like an issue. It cannot be changed from the page or by an agent. | GitHub returns pull requests among a repository's issues. Jack wants them visible but apart, the way each epic has its own section on the beads Issues page. Reviewing and merging belong on GitHub. |
| What the product keeps | Nothing. GitHub is read live behind a short cache, as Jira is. No tables. | Same reasons as Jira: no sync to go stale, no copy of someone else's data. |
| What can be changed | Status (or open and closed), assignees and comments. | The same three as Jira. |
| Agent tools | Five actions of the plugin's own, matching Jira's five, offered to the built-in assistant and to Claude Code and Codex sessions as a hosted tool server. GitHub's official tool server is not used. | Only the plugin's own actions can confine an agent to the project's repositories, apply the product's grants and the rule that a person must be asking, and hand back links to the issue's page in the product. |
| Names that never change | The connection id `github`, the plugin id and view path `github-issues`, the tool ids `github-issues.read`, `github-issues.write` and `github-issues.comment`, the tool server `github` and its action names once phase 4 fixes them. | Stored connections, grants, page addresses and agents' own definitions hold these. They must survive the move to the shared repository untouched. |
| The product's name | Neither package writes "Candy Mountain" into anything a person or an agent reads. Every such text takes the product's name and its word for a workspace from the product. | The Jira packages wrote the name in and must be reworked before they can be shared. Writing these ones generic from the first day makes the last phase a move. |
| The page's code | Its own components, built as a copy of the Jira page's structure, including its own copy of the markdown renderer. | That is how the Jira page was built from the beads Issues page. Sharing them is a change to the platform, and not this plan's. |

## GitHub facts the phases rely on

- A fine-grained token needs the repository permissions Issues (read and write) and Metadata (read), and covers repositories of one owner only. A classic token needs the `repo` scope.
- GitHub lists pull requests among a repository's issues, marked as such, in one sequence of numbers with them. From that list a pull request has what an issue has (title, author, assignees, labels, milestone, body, conversation) plus whether it is a draft and whether it was merged. Its reviews, changed files and checks are not there. A fine-grained token may need the Pull requests permission (read) as well to be given them; this is confirmed in phase 1.
- A long list is read by following the "next" link GitHub gives, never by counting pages.
- When the token's owner lacks the rights, GitHub accepts a change to assignees and silently drops it. A write is only known to have worked by reading the answer.
- There are no workflows: any status can be set from any other.
- A transferred issue answers with a redirect to its new place. A private repository the token cannot see answers as not found.
- A rate-limit refusal, a missing permission and an organisation's single sign-on requirement can all arrive with the same status code, and are told apart by the answer's headers.
- Search allows 30 requests a minute and answers at most 1000 results. Repository qualifiers in a query add up, so a query can widen a search unless it is stopped.
- Issue and comment text is markdown that often holds a little HTML: comments left by issue templates, pasted images as image tags, collapsible blocks.

## Not in this plan

Creating issues, editing titles, bodies, labels, milestones or types. Changing a pull request in any way, and showing its reviews, changed files or checks. GitHub Projects and iterations. Custom issue fields. Signing in as a GitHub App, per signed-in person, or to GitHub Enterprise Server and GHE.com. Webhooks. Starting agent work from a GitHub issue. Letting people in Slack make agents write to GitHub. Installing the capability in a hub, which is that hub's own step once the packages are published. Sharing page components or the markdown renderer between the issues plugins.

Hiding a plugin that was never set up from the side bar is a platform change with its own bead (`platform-6ha`). Until it lands, an admin sees the GitHub entry with a warning in a project that has no GitHub connection.

## Phases

| Phase | Capability | Depends on |
| --- | --- | --- |
| 1 | [The GitHub connection](phase-1-github-connection.md): a project can be connected to GitHub and the connection can be tested. | |
| 2 | [The GitHub issues page, read-only](phase-2-issues-page.md): the list, its groupings and filters, the pull request section, and one issue. | 1 |
| 3 | [Changing issues from the page](phase-3-changes-from-the-page.md): status, assignees and comments. | 2 |
| 4 | [GitHub tools for agents](phase-4-tools-for-agents.md): the five actions, for the assistant and for agent sessions. | 3 |
| 5 | [A shared capability](phase-5-shared-capability.md): both packages published from the capabilities repository, Candy Mountain running the published ones. | 4 |

Phase 4's two reading actions need only phase 2, so that part can run beside phase 3. Phase 5 can start once phase 4 is done and tested by hand, not before: a published version cannot be published again, and ids and names are frozen from then on.

Candy Mountain stays green at the end of every piece of work: lint, typecheck, test and build. No test reaches the real GitHub.
