# herdr-app mods

Personal mods for the [Herdr app](https://herdr.dev) (`herdr-app`, `~/.config/herdr-app`).

## branch-changes

The Changes panel with two scopes:

- **Uncommitted**: the working tree against `HEAD`, untracked files included, with the commit box. Same as the shipped `changes` mod.
- **Branch**: everything since the branch forked from the default branch (`origin/HEAD`, else `origin/main`, `origin/master`, `main`, `master`): its commits plus the working tree. The commit list above the files narrows the diff to one commit; **All changes** goes back to the whole branch.

The chosen scope is remembered.

The panel lists the files. Clicking a file (or **Review**) shows the diff in a review pane split to the right of the focused terminal. If the tab already has a review pane, the click scrolls it to that file. The review pane shows every file's diff in one list; click a file header to fold it. The panel highlights the file at the top of the review pane.

## Install

```sh
./install.sh
```

It checks the mod, symlinks `mods/branch-changes` into `~/.config/herdr-app/mods/`, clones the shipped `main` layout as `main-branch-changes`, points its `changes` panel block at `branch-changes`, and switches to it. The tab bar's **Changes** button then opens this mod.

`ctrl-shift-l` switches layouts; `herdr-app do layout.switch '{"name":"main"}'` goes back to the shipped one. The clone does not get Herdr's future changes to `main`.

## Develop

Edits reload live. After each change:

```sh
herdr-app check mods/branch-changes
herdr-app status
```
