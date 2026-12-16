# Phase 5: a shared capability

## What and why

After phase 4, GitHub issues works in Candy Mountain and nowhere else: its two packages live in Candy Mountain's repository, so no other product built on the platform can install them. This phase moves them to the shared capabilities repository, where they are published as the GitHub connection and the GitHub issues plugin for any product, and switches Candy Mountain over to the published packages. After it, a hub installs GitHub issues the way it installs any shared plugin.

Nothing a person or an agent sees in Candy Mountain changes. The ids, the connection's fields, the routes, the page addresses, the tool server's name and the actions' names stay exactly as they are, because Candy Mountain's stored connections, grants and agents' definitions hold them. Nothing needs migrating.

Start this phase only once phase 4 has been tested by hand. A published version can never be published again, and the names above are frozen from the first release.

## Publishing from the capabilities repository

Both packages exist in the capabilities repository under its scope, with every test they have in Candy Mountain, and are released. They do in any product what they do in Candy Mountain.

- **Generic.** Nothing the packages ship names Candy Mountain. The earlier phases were written to take the product's name and its word for a workspace from the product, so this should be a check rather than a rework. A test runs the plugin in a product with another name and sees that name in an action's description, in the line added to an agent's comment and in the refusal given in a conversation held for people outside the product.
- **What that repository asks.** The packages meet everything it asks of a published connection and a published plugin: how a package is named, described and built, what it may publish, its place in the generated package catalogue, a changeset and a release. They work against the platform version that repository is pinned to, without moving the pin.
- **The fake GitHub.** That repository keeps fakes other packages' tests need in its shared test package, and a published package ships no test support. The fake GitHub moves there, so a product's own tests can still get it. The repository connection's tests already fake GitHub's address for branches and pull requests; the two must not fight over it.
- **The development distribution** enables both packages, with the plugin in its Issues module.
- **Stand-ins.** That repository promises a mode in which every outside service has a stand-in and nothing leaves the machine. With GitHub added, the promise covers GitHub: the seeded workspace has a GitHub connection, and its GitHub page shows issues that can be given a status, assigned and commented on.
- **Wording.** Where the READMEs and code comments say project and mean the product's workspace, they say workspace, the architecture overview's word. Text a person reads at run time keeps using the product's own word.

Candy Mountain's own copies are left untouched by this part.

## Candy Mountain runs the published packages

Candy Mountain installs the two published packages at exact versions, as it does every other shared plugin and connection, and deletes its own copies. Its product lists, its daemon's definitions and the web address it passes for agents' links point at the published packages. Its own tests that used the fake GitHub get it from the shared test package. If the published packages need a newer platform than Candy Mountain is on, Candy Mountain moves to it as part of this.

## What a hub does afterwards

Not part of this plan, but what this phase makes possible: a hub adds the two packages, lists the connection and the plugin in its product, and puts the plugin in a module. A hub whose workspaces are remote repositories needs nothing else, since GitHub issues needs no local checkout.

## Human test

Start Candy Mountain on its existing data. The repository holds no GitHub packages of its own. A project's GitHub connection is still healthy without being saved again, its GitHub page lists the issues by milestone, and an issue opens, changes status, is assigned and takes a comment. Ask an agent to comment on an issue: the comment ends with the line naming Candy Mountain, and the link it hands back opens the issue's page. In the capabilities repository, start the stand-in mode and see a GitHub page with issues in the seeded workspace, with nothing leaving the machine.
