# Phase 1: the GitHub connection

## What and why

Candy Mountain has no way to reach GitHub's issues. This phase adds the connection `github`: the one place that holds a GitHub token, knows which repositories a project looks at, and makes every call to GitHub. Everything later in the plan asks this connection for a signed-in client and never touches the token, exactly as the Jira plugin asks the Jira connection. That keeps one place to change when signing in changes, for instance to a token per person.

It is a connection package of Candy Mountain's own, a sibling of the Jira connection, and brings one connection type. It has no page of its own beyond its entry on the Connections page.

## The connection type

- **Account and target.** The account is the token. The target is one or more repositories, each written as owner and name. It can be held by the instance or by a project, one per owner. So a project has a GitHub connection wholly its own, or names its repositories on the instance's token, or uses the instance's connection as it is. The instance's connection may name no repositories and is then only an account.
- **What it says it reaches**, on the Connections page: who the token signs in as, the named repositories, their issues and comments and who can be assigned, and changing status, assignees and comments under the token owner's name.
- **What is checked on save.** Repository names that are not an owner and a name are refused before anything is stored. The token's field says which permissions a fine-grained token needs and which scope a classic one needs. Whether a fine-grained token needs the Pull requests permission to be given pull requests is not documented clearly; confirm it against the real GitHub in this phase and word the field to match.
- **The health check** signs in and says who as, then looks at each named repository and says for each whether it can be read, whether issues are turned on there, whether the token can read its issues, and whether it can read its pull requests. A token that reads issues and not pull requests is healthy, and the check says pull requests will not be shown. A repository that fails names GitHub's reason. GitHub does not tell a missing repository from one the token cannot see, and the message says so rather than guessing. A token from a different owner than a repository is the usual cause with fine-grained tokens, and the message should help a person get there. Whether the token may also write cannot be checked without writing; the check says what it did not verify. No message ever holds the token.
- **Each project's own check.** A project that names repositories on the instance's token is checked with that token for its own repositories, so one token can be healthy for one project and not another.

## Getting a client

One service is the only way another capability gets a signed-in client: given a project and the person the request is for, it answers the client and the project's repositories, or a reason there is none with a sentence a person can act on (no connection, no token, no repositories named, not tested, unhealthy, token unreadable). It answers at once from what is stored and never calls GitHub. The person does not change the answer today; they are asked for so that a token per person can be added later behind the same door.

## Talking to GitHub

- **The client** is the only code that makes requests to GitHub. It names itself to GitHub with the product's name, asks for the current API version, and relies only on the list of assignees, never the single assignee the newer version removed.
- **Failures** come from a closed list a caller can act on: the token was refused, a permission is missing (naming which, when GitHub says), the organisation wants the token authorised for single sign-on (with where to do it), not found, GitHub refused the request, rate limited (with how long to wait when GitHub says), GitHub is failing, GitHub could not be reached, and an answer that is not GitHub's. GitHub uses one status code for several of these, so they are told apart by the answer's headers. The token never appears in a message.
- **Nothing retries on its own**, and every call can be cancelled.

## Reading and changing issues

The operations hide GitHub's quirks behind plain shapes, so the plugin never sees them:

- **Reading:** a repository's issues and pull requests (open ones, and closed ones updated since a given time, most recently updated first, up to a limit, saying when there were more), one issue or pull request, its comments, the people who can be assigned in a repository, the statuses an issue can be given, an issue's parent, and who the token signs in as. Also a search, for the agent tools.
- **Issues and pull requests are always told apart.** GitHub returns both from the same calls and numbers them in one sequence. Every answer says which one it is, so a caller can never mistake a pull request for an issue. A pull request carries what GitHub's issue list gives for it: the fields an issue has, and whether it is a draft, open, merged or closed without merging. Its reviews, changed files and checks are not read.
- **A status is a name and a category**, whichever of GitHub's two models the repository has (see the overview's decisions). A repository without GitHub's issue statuses must behave correctly, and so must one where the preview's answers have changed shape: fall back to open and closed.
- **A transferred issue** is followed to its new place and answered under its new repository and number.
- **Changing** applies to issues only; asked to change a pull request, an operation refuses before anything is sent. It covers: giving an issue a status (or closing it with a reason, or reopening it), adding and removing assignees, and adding a comment. Each answers the issue or comment as GitHub then has it.
- **Assignee changes are verified.** GitHub accepts and silently drops them when the token's owner lacks the rights or the person cannot be assigned, so the operation compares what GitHub answered with what was asked and fails with a clear reason when they differ.
- **Comments** are markdown sent as written. A blank one and one over the length limit are refused before anything is sent. The limit is set safely under GitHub's, which is not documented; confirm it against the real GitHub during this phase.

## Tests

A fake GitHub stands in for the real one, so no test reaches the network: it checks the token as GitHub does, pages lists by "next" link, mixes pull requests into issue lists (and leaves them out for a token told not to see them), drops assignee changes silently when told to, answers with and without issue statuses, and produces each failure above. It is offered to other packages' tests, since the plugin's tests need it.

## Part of Candy Mountain

The connection is listed in Candy Mountain's product and its daemon, has an icon on the Connections page, and belongs to no module: a connection has nothing to enable.

## Human test

In Candy Mountain, open a project's Connections page and add a GitHub connection with a fine-grained token for a test repository. Test it: it says who it signed in as and that it can read the repository's issues and pull requests. Add a second repository name that does not exist and test again: it says which one it cannot read and why, and the connection is unhealthy. Remove it, test, and it is healthy again. Then set the token on the instance's Connections page instead, name the repository on the project, and see the project's connection healthy on the instance's account.
