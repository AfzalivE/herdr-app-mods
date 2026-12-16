# herdr-app mods

Personal mods for the [Herdr app](https://herdr.dev) (`herdr-app`, `~/.config/herdr-app`).

## branch-changes

The Changes panel with two scopes:

- **Uncommitted**: the working tree against `HEAD`, untracked files included, with the commit box. Same as the shipped `changes` mod.
- **Branch**: everything since the branch forked from the default branch (`origin/HEAD`, else `origin/main`, `origin/master`, `main`, `master`): its commits plus the working tree. The commit list above the files narrows the diff to one commit; **All changes** goes back to the whole branch.

The chosen scope is remembered. To compare with another branch, click the base in the Branch row (`main vs origin/main`) and pick one; **Auto** goes back to the default branch. The base is kept per repository.

The panel lists the files. A file git sees as renamed (git's `diff.renames`, on by default) shows once, marked `R`, with `← <old path>` beside it; its diff shows only what changed in its content. Clicking a file (or **Review**) shows the diff in a review pane split to the right of the focused terminal. If the tab already has a review pane, the click scrolls it to that file. The review pane shows every file's diff in one list; click a file header to fold it. The header of the file at the top stays there while you scroll through its diff, until the next file's header pushes it up; click it to fold that file, which leaves its header at the top. Check **Viewed** at the right end of a header to mark the file viewed and fold it; the title counts the viewed files. A viewed file opens folded until its diff changes, then its box is unchecked again. Viewed files are remembered per repository. While a review pane is open, the panel shows the same checkbox beside each file, and viewed files' names are dimmed. Between hunks, **+N more lines** shows the unchanged lines; for longer gaps, **+10 ↓** and **+10 ↑** show 10 more under the hunk above or over the hunk below. A row after the last hunk opens the rest of the file. The panel highlights the file at the top of the review pane.

Drag over a line's text to select it; double-click selects a word, triple-click the line, and Shift-click moves the end of the selection. **Cmd-C** copies the selected lines, **Cmd-A** selects every line shown. **Cmd-F** opens a find bar under the title (with the selected text, when it is on one line): it finds text in the lines shown, ignoring case. **Enter** and **Shift-Enter** (or **Cmd-G** and **Cmd-Shift-G**) go to the next and previous match, and **Esc** closes it. Folded files are not searched.

Hold **Cmd** over a name to underline it, and **Cmd-click** to go to its definition in the changed files (or **F12** on the selected name). When the definition is outside the shown lines, the gap opens to show it; several definitions are listed to pick from. **Cmd-click** on a definition, a name with no definition in the changed files, or **Shift-F12** lists the name's references: whole-word uses in the review's lines, folded files included. **Ctrl-minus** goes back. Definitions come from [Universal Ctags](https://ctags.io) (`brew install universal-ctags`); without it, the comment bar says to install it. It is found through your login shell, since macOS's `/usr/bin/ctags` is a different program. Names match by text only, so two methods with one name are both listed.

In the review pane, click the **+** on a line number, or drag from it over a range, to open a comment box under the lines. Comments show under their last line and are kept until you send them; hover one for its edit and delete buttons. **N Comments** at the bottom lists them by file: click one to scroll to it, or hover it to edit or delete it. **Send to agent** pastes them into the agent of the review pane's tab (else its first terminal) without pressing Enter. It uses the clipboard and puts its old text back after a second.

## branch-prs

**PRs N**, at the right end of the top bar, lists the pull requests of the focused terminal's branch stack, from `gh`: the PRs of the branches it is based on, down to the default branch, its own, and the PRs based on it. Click one to open it in the browser. When `gh` is not on Herdr's PATH (mise, asdf), it is found through your login shell.

## open-in

**Open in** in the top bar, left of **PRs**, opens the focused terminal's worktree (the Git checkout that holds its folder, else the folder) in another app: one you added, or **Finder**. Arrows and **Enter** pick one from the keyboard. The button hides for a terminal on another machine, since the apps run on this one. The command palette has **Open in…** and **Open in: Customize apps…**.

**Customize apps…** lists the apps, with buttons to edit and delete them. **Add app** asks for a name and a command, and suggests the installed apps that match the name (`open -a "Android Studio"`). Each command gets the worktree's folder as its last argument: `zed --existing` runs `zed --existing <folder>`. Commands run in `/bin/sh` with your login shell's PATH, so tools from mise or `~/.bin` are found; aliases and shell functions are not. An app that exits with an error within a second shows its error.

Each app shows its icon. It comes from the app that `open -a` names, else the app that holds the command's program (`zed` links into `Zed.app`), else the installed app of the same name. In the app's form, **Choose…** picks another icon, from an app or an image file, and **Automatic** goes back to the found one. The icons are drawn into `~/.config/herdr-app/open-in/icons/`, and drawn again when their file changes.

The apps are kept in `~/.config/herdr-app/open-in.json`, which you can also edit. `icon` is optional:

```json
{ "apps": [{ "name": "Zed", "command": "zed --existing", "icon": "/Applications/Zed.app" }] }
```

## open-html

**Cmd-click** on an HTML file in a terminal (`.html` or `.htm`) opens it in the default browser, even when another app (an editor) is the default for HTML files. It handles plain paths (`/Users/me/report.html`) and `file://` URLs. Files in a terminal on another machine, and paths that do not resolve to a local file, go to Herdr's usual opener. The mod has no view, only `link.js`.

## Install

```sh
./install.sh
```

It checks each mod, symlinks it into `~/.config/herdr-app/mods/`, clones the shipped `main` layout as `main-branch-changes`, points its `changes` panel block at `branch-changes`, puts `open-in` and `branch-prs` blocks at the right end of the top bar, adds `open-html` to its `link_handlers`, and switches to it. The tab bar's **Changes** button then opens this mod.

`ctrl-shift-l` switches layouts; `herdr-app do layout.switch '{"name":"main"}'` goes back to the shipped one. The clone does not get Herdr's future changes to `main`.

## Develop

Edits reload live. After each change:

```sh
herdr-app check mods/branch-changes
herdr-app status
```
