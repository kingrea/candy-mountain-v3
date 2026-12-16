# Phase 3: changing issues from the page

## What and why

The page shows GitHub issues but a person still has to go to GitHub to act on one. This phase lets a person with write access change an issue's status and assignees and add a comment from its detail, in the slide-over and on its own page, the same three changes the Jira page offers and in the same places.

Everything is written to GitHub under the name of the owner of the connection's token, whoever in Candy Mountain made the change. The page says so where it matters, as the Jira page does beside its comment box.

## What the daemon serves

Three writes, behind the platform's gate: status and assignees need the plugin's write tool, commenting its comment tool. Each goes through the same operations as the reads, so the agent tools in phase 4 get the same checks.

- **Scope first.** The issue is read before it is changed, so an issue outside the project's repositories and an unknown one are not found, a pull request is refused as one, and GitHub is never asked to change them.
- **Values are checked before GitHub is called**, and a bad one is refused with a clear reason.
- **Each write answers the issue as GitHub has it afterwards**, with the statuses it can be given from there, so the page updates the detail and the list's entry without another read. A comment answers the comment.
- **The list cache** is forgotten for the project once a write has been sent, whether it succeeded or not.
- **A change GitHub dropped is a failure.** GitHub accepts an assignee change and silently ignores it when the token's owner lacks the rights or the person cannot be assigned there. The person making the change is told it did not take and why that usually is, not shown a success.
- **Repeating is safe** for status and assignees: asking again for what is already so changes nothing. A repeated comment is a second comment.

## Status

The status in the detail becomes a control listing what the issue can be given, never the one it already has.

- In a repository with GitHub's issue statuses, those are the choices.
- Everywhere else the choices are closing it as completed, closing it as not planned, and reopening it.
- GitHub has no workflows, so no choice is ever unavailable because of where the issue is now. The Jira page's handling of a status that cannot be reached is not needed.
- Closing as a duplicate is not offered: it needs the other issue to be named, and that is not part of this plan. An issue already closed as a duplicate shows as such.

## Assignees

An issue can have several. The control shows them all and lets a person add someone who can be assigned in the issue's own repository (searchable by name or login, the token's owner marked as me), remove any one of them, and assign it to me in one step. With several repositories, the people offered are those of the issue's repository, not of all of them.

## Commenting

A markdown box under the comments, with the note saying whose name GitHub will put on the comment. It behaves as the Jira page's box does: disabled while empty, counting near the limit, refusing past it, busy while posting so a second submit does nothing, the new comment appearing at the end at once, and the text kept when the post fails. Comments cannot be edited or deleted here, and mentions and attachments are whatever the markdown says to GitHub.

## While and after a change

One change runs at a time on a control, which stays on the old value until GitHub has made the change. A failure leaves the old value and says what was tried and why: the reason, GitHub's own words when it gave any, and how long GitHub asked to wait when it said. An issue that no longer matches the list's filters after a change (closed, or assigned away from me) leaves the visible list as it would after a reload.

A pull request is read-only here for everyone: its detail shows plain values and no comment box, and the daemon refuses a change to one with a sentence saying pull requests are changed on GitHub.

A person without the tools sees plain values and no comment box. The daemon's gate is the real check either way.

## Human test

As a person with write access, open an issue from the list. Change its status and see the badge change in the detail and in the list, and the same on GitHub. Close an issue and see it leave the list while Show done is off. Add a second assignee, remove the first, use Assign to me, and check GitHub each time. Post a comment and see it appear at once and on GitHub under the token owner's name. Use a token without write rights on a repository and try to assign: the page says the change did not take. Open a pull request and see no controls and no comment box. Lower your access to read and see plain values and no comment box on issues too.
