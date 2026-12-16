# Phase 4: GitHub tools for agents

## What and why

An agent working in a project's code cannot see the GitHub issue it is working on, or report back on it. This phase gives agents the project's GitHub issues with the same limits as the page: five actions, defined once on top of the operations the page's routes use, and offered wherever Jira's actions are offered. An agent that already works with Jira's tools should find GitHub's the same.

The Jira plugin is the model for everything here: how an action is defined independently of the surface that calls it, how grants are checked on every call, when a write is allowed, what a result and a refusal look like, how the hosted tool server decides which sessions it applies to, and how sessions held for people outside the product are treated. Where this document is silent, do what the Jira plugin does.

## The five actions

| Action | Needs | What it does |
| --- | --- | --- |
| Search issues | read | Finds issues in the project's repositories by text, assignee, status category, milestone, label, or a query in GitHub's own search words. Answers a short list without bodies, and says when more matched than the limit. |
| Get an issue | read | One issue with its fields, its body, the statuses it can be given and its latest comments, long text cut to a stated length and marked as cut. |
| Set an issue's status | write | Gives the issue a status by name, or closes or reopens it. Says when it was already there. |
| Assign an issue | write | Adds or removes an assignee: me, a person by name, login or the start of either, or unassigned to clear them. |
| Add a comment | comment | Adds a markdown comment. |

Their names are fixed in this phase and never change afterwards, since agents' own definitions will list them. They carry a prefix that tells them apart from Jira's in the built-in assistant, where both sets appear together.

- **Naming an issue.** A number, a number with its repository, or a pasted link to the issue on GitHub. When the project names several repositories and only a number is given, the action asks which repository instead of guessing. A link to a repository the project does not name is not found and is never followed.
- **Pull requests.** Get answers a pull request as it would an issue, marked as a pull request, so an agent asked about one can read it. Search finds issues only. The three writing actions refuse a pull request with a sentence saying it is changed on GitHub, and GitHub is not called.
- **Every result** names the issue by number and title and carries two links: the issue on GitHub and its page in the product, made with the web app's address so the link works outside the product too. The field holding the product's link has a name that fits any product.
- **Refusals** are whole sentences an agent can pass on, with the same information as data: the people who matched an ambiguous name, how long GitHub asked to wait.

## Confining a search

Whatever a search asks for, it reaches only the project's repositories, twice over: the query sent to GitHub names them, and any result from elsewhere is dropped.

GitHub's search words make this different from Jira's. Repository, owner and organisation qualifiers add up rather than narrow, so a query an agent writes could widen the search. A caller's query that names a repository, an owner, an organisation or a user's repositories is refused before GitHub is called. A search always asks for issues, never pull requests, whatever the query says. Search has its own, much smaller rate limit than the rest of GitHub, and a refusal for it says how long to wait.

## Who may do what

- **Grants.** An action is offered and carried out only while the person the agent acts for holds that action's tool in the project and the plugin is ready there. The grant is checked on every call.
- **A person must be asking.** The three writing actions run only while a message from a signed-in person, sent in that conversation, is being answered. On a message the product sent, with no turn running, or in a conversation held for people outside the product (a Slack thread), they are refused with a reason the agent can pass on, and GitHub is not called. The reading actions do not ask.
- **Comments say an agent wrote them.** GitHub shows the comment under the token owner's name, so an agent's comment ends with a line of its own saying it was written by an agent through the product, named by the product's own name. The line counts toward the length limit and is never added twice.

## Where the actions are offered

- **The built-in assistant**, each action with its tool as its permission.
- **Claude Code and Codex sessions**, as a hosted tool server named `github`, served by the daemon so that nothing of the connection reaches an agent. Its name and its actions' names must be ones a session launch accepts: a launch refuses names outside its pattern, and a refused name would stop every agent session in a project where GitHub is ready from starting.
- **Standing instructions.** A session that received the tools is told in a few lines that the project is connected to GitHub and which repositories it covers, to look up an issue when a message names one by number or link, to give both links when it mentions an issue, and that every change is made under the token owner's name so it makes one only when a person asks in the current message. It is also told to use these tools for the project's issues rather than the `gh` command, which may be signed in as someone else on the machine and is not confined to the project. Sessions without the tools are told nothing. The text is produced from stored facts without calling GitHub, so it never delays a session's start.

## Verifying reach

As was done for Jira, check with the real Candy Mountain product, and a script standing in for the agent, that a project-defined Claude Code agent and Codex agent are launched with the server and can read through it, that a person without the grant or a project without the connection gets a launch without it, and that a write is made for the person who asks and refused otherwise. Record what could not be verified without a real Claude Code or Codex.

## Human test

In a project with a healthy GitHub connection, ask the built-in assistant for "my open GitHub issues" and get a list with links that open the issue's page in Candy Mountain. Ask it to comment on one: the comment appears on GitHub ending with the line that says an agent wrote it. Start a Claude Code chat in the project, paste a link to an issue and ask what it is about; then ask it to close the issue and see it closed on GitHub. Ask it to search with a query naming another repository and see it refused. As a person with read access only, ask for a comment and see the refusal. In a project with no GitHub connection, start a chat and confirm no GitHub tools are offered.
