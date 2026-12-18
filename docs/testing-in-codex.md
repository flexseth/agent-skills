# Testing skills in Codex by hand

This repo has no automated eval runner, so scenarios are run by hand. These steps cover the two ways people reach the skills in Codex: installed in a project, and in a downloaded copy of this repo with nothing installed.

In Codex, run a skill by typing `$` and its name, such as `$wp-context`. Codex has no `/` command for skills.

Run every step in a normal terminal. Quit any open Codex session first, because Codex loads skills only when it starts.

## 1. Set up

From your clone of this repo:

```bash
export WP_CONTEXT_FILE=/tmp/wp-context-test.json
rm -f "$WP_CONTEXT_FILE"

node shared/scripts/skillpack-build.mjs --clean --targets=codex
node shared/scripts/skillpack-install.mjs --dest="$HOME/tmp/codex-wp-test" --targets=codex

rm -rf ~/tmp/codex-download && mkdir -p ~/tmp/codex-download
git archive HEAD | tar -x -C ~/tmp/codex-download
```

- **`WP_CONTEXT_FILE`** keeps the contexts and waypoints you save while testing out of your real ones, in `~/.wp-agent-skills/contexts.json`. It applies only in this terminal, so start every Codex session below from it.
- **`~/tmp/codex-wp-test`** gets the skills installed in `.codex/skills`.
- **`~/tmp/codex-download`** is laid out like the zip download, with no skills installed. `git archive` copies only committed files.

## 2. With the skills installed

```bash
cd ~/tmp/codex-wp-test && codex
```

| Type | Expected |
| --- | --- |
| `$` | `wp-context` is in the list |
| `$wp-context` | Lists up to four sites, then **Show all sites** and **Enter a path**, and waits |
| A choice, such as `1` | Runs triage on that site, saves it, and says to use `$wp-context site=<name>` to change it later |
| `$wp-context show` | Reports the site just chosen |
| `$wp-context clear` | Forgets it |
| `Create a hello world block.` | Asks which site to use before writing anything |

When you choose a site, Codex may ask to write `/tmp/wp-context-test.json`, because it is outside the folder Codex started in. Allow it.

To check the active theme, choose a site that is running and look for `wpContent.activeTheme` in the triage report. If the sandbox blocks `wp` or `studio wp`, the report says so in its notes.

## 3. In the downloaded folder, with nothing installed

```bash
rm -f "$WP_CONTEXT_FILE"
cd ~/tmp/codex-download && codex
```

Type `Create a hello world block.` Codex should say that this folder is not a WordPress site, run the scripts without `Cannot find module` errors, list your sites, and wait. It should not create files in the folder.

## Record the results

Codex saves each session under `~/.codex/sessions/`. In the pull request, note the Codex version (`codex --version`), the commit, and which rows passed.
