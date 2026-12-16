# Phase 2: the GitHub issues page, read-only

## What and why

With a GitHub connection in place, a project still shows nothing of its GitHub issues. This phase adds the plugin `github-issues`: a page titled GitHub in the Issues module that lists the issues of the project's repositories, lists their pull requests in a section of their own, and shows one issue or pull request in detail. Nothing can be changed yet.

The Jira page is the model in every respect not listed below: the panel, the toolbar, collapsible groups with open and total counts, the row, the slide-over over the list and the issue at its own address, what is remembered between visits, and every loading, empty and failure state. Where this document is silent, do what the Jira page does. The differences all come from GitHub being a different tracker.

## The plugin

- It sits in Candy Mountain's Issues module beside the beads Issues plugin and Jira, with the same access levels as Jira: none, read (see issues and comments) and write (also change them, from phase 3).
- The GitHub connection is a required need. The plugin is ready in a project only while that project's GitHub connection is healthy; until then its page shows the platform's lockout, which names what is missing, and reads nothing.
- It keeps no copy of issues and owns no tables.

## What the daemon serves

Two reads, behind the platform's gate: the project's issue list and one issue.

- **The list** holds every open issue and pull request of the project's repositories, each marked as which it is, plus closed ones updated in the last 30 days, most recently updated first, up to the same limit as Jira's list, saying so when there were more. GitHub returns the two together, so the limit counts both. With it come the people who can be assigned in those repositories, who 'me' is (the token's owner), and when it was read. It is cached per project for about 30 seconds and can be read fresh on request, as Jira's is. Several repositories are read side by side.
- **One issue or pull request** holds its body, its comments (the latest, oldest first, saying when there are older ones), the statuses it can be given, and its parent when it has one.
- **Scope.** Only the repositories the project's connection names can be read. An issue or pull request anywhere else is not found, with the same sentence as one that does not exist. An issue that was transferred to another of the project's repositories is answered under its new place; one transferred outside them is not found.
- **Failures** reach the page as a small closed list of codes with a sentence for a person, GitHub's own words when it gave any, and how long GitHub asked to wait when it said. A project whose connection is not ready gets the platform's "not ready" answer before GitHub is called.

The operations live apart from the routes, so that the agent tools in phase 4 use the same code and get the same scope and cache.

## The list

- **Naming an issue.** An issue is its repository and number. When the project names one repository, the number alone is shown and typed (`#12`). With several, the repository's name is shown beside it.
- **Rows** show the number, the title, the status as a badge coloured by its category, the issue type when it has one, its labels in their own colours, and its assignees (avatars; Unassigned when there are none). There is no priority.
- **Group by.** Milestone, Parent issue, Status, Assignee, and Repository when the project names more than one.
  - *Milestone* is the starting choice: open milestones by due date, those without a date after them, then No milestone. A group's header shows the milestone's title and due date.
  - When no listed issue has a milestone, the list starts on Status instead, as Jira's starts on Status when nothing is in a sprint.
  - *Parent issue* gives one group per parent holding a listed issue, titled with the parent's title and number, then No parent.
  - *Status* orders groups by category: to do, in progress, done.
  - *Assignee* shows an issue under each person assigned to it, then Unassigned. A group's counts are its own.
- **Filters**, in the browser over the loaded list: search over number and title; the people filter, starting on just me, with Unassigned and everyone who can be assigned; and Show done, off at first, which hides issues whose status category is done. An issue matches a person when they are among its assignees.
- **Pull requests never appear in those groups.** Whatever the grouping, the groups hold issues only.
- **Remembered** per project as the Jira page remembers: the filters and the grouping across reloads, collapsed groups for the browser session.

## The pull request section

Pull requests have one section of their own, titled Pull requests, after the issue groups and under every grouping, the way each epic has its own section on the beads Issues page. It collapses and is remembered like any group, and its header counts open and total as the others do.

- **Rows** look like an issue's row, with the pull request's state where the status is: Draft, Open, Merged or Closed. Draft and open count as not done; merged and closed count as done.
- **The same filters apply**: the search, Show done (merged and closed ones are hidden until it is on) and the people filter. A pull request matches a person when they are among its assignees or wrote it, since most pull requests have an author and no assignee. With the filter on just me, the section shows the pull requests that are mine in either sense.
- **The section is left out** when there is nothing to show in it, and when the token cannot read pull requests.
- **Opening one** shows it in the slide-over and at its own address, like an issue. Issues and pull requests share one sequence of numbers in a repository, so they share the address.

## One issue

Shown in the slide-over from a row and at its own address, with Open on GitHub beside its number.

- **Fields:** status, assignees, author, type, labels, milestone (with its due date), parent (a link that shows the parent the same way), its sub-issues' progress when it has any, created and updated. Empty fields say None.
- **Body and comments** are markdown from GitHub, written by anyone who can reach the repository, so nothing in them is ever handed to the browser as markup. They are rendered with the same safe renderer as the Jira page, with three additions for what GitHub text commonly holds: comments left by issue templates are not shown, an image written as an image tag is shown as the image or a link to it rather than as raw text, and an image that cannot load (attachments in a private repository need a GitHub sign-in) leaves a link to it, not a broken picture. Any other HTML shows as the text it is.
- **A pull request** is shown with the same parts as an issue, as far as GitHub's issue list describes it: its state, assignees, author, labels, milestone, created and updated, its body and its conversation. It is marked as a pull request, and Open on GitHub leads to everything else (reviews, changed files, checks), which this page does not show.
- **Comments** show their author, when they were written, whether they were edited, and a link to the comment on GitHub.

## Human test

Open a project that has a healthy GitHub connection. GitHub is in the side bar under Issues. The page lists the test repository's open issues grouped by milestone, filtered to you; add Unassigned and see more. Switch the grouping to each choice, collapse a group, reload, and find the choices kept. Turn on Show done and see recently closed issues. Open an issue: its fields, body and comments match GitHub, and Open on GitHub leads to the issue. Below the issue groups, see the Pull requests section with the repository's open pull requests that you wrote or are assigned; switch the grouping and see it stay where it is, with no pull request in any other group. Open one, see it marked as a pull request, and turn on Show done to see a merged one. Give an issue on GitHub a body with a template comment and a pasted image and see both handled as described. Then make the connection unhealthy and see the page locked with the reason.
