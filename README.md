# herdr-app mods

Personal mods for the [Herdr app](https://herdr.dev).

## Mods

### branch-changes

A Changes panel with two scopes:

- **Uncommitted**: working tree against `HEAD`, with the commit box.
- **Branch**: all changes since the branch forked from the default branch. Click the base to compare with another branch.

Click a file to open a review pane with every diff in one list. Features:

- Fold files, and mark them **Viewed**.
- Expand the unchanged lines between hunks.
- Find (**Cmd-F**) and copy (**Cmd-C**).
- Go to definition (**Cmd-click** / **F12**) and find references (**Shift-F12**). This needs [Universal Ctags](https://ctags.io): `brew install universal-ctags`.
- Comment on lines, then **Send to agent** to paste the comments into the tab's agent.

### branch-prs

**PRs** in the top bar lists the pull requests in the current branch stack, from `gh`. Click one to open it.

### open-in

**Open in** in the top bar opens the current worktree in Finder or an app you add. To add, edit, or delete apps, use **Open in: Customize apps…** in the command palette. It suggests installed apps that match a name. Apps are kept in `~/.config/herdr-app/open-in.json`, which you can also edit:

```json
{ "apps": [{ "name": "Zed", "command": "zed --existing" }] }
```

The command gets the folder as its last argument.

### open-html

**Cmd-click** on an `.html` file in a terminal opens it in the default browser.

## Install

```sh
./install.sh
```

This symlinks the mods into `~/.config/herdr-app/mods/` and switches to a `main-branch-changes` layout that uses them. To go back to the shipped layout:

```sh
herdr-app do layout.switch '{"name":"main"}'
```

## Develop

Edits reload live. After a change, run:

```sh
herdr-app check mods/<mod>
herdr-app status
```
