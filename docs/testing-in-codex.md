# Testing skills in Codex by hand

This repo has no automated eval runner, so scenarios are run by hand. These steps cover the two ways people reach the skills in Codex: installed in a project, and in a downloaded copy of this repo with nothing installed.

In Codex, run a skill by typing `$` and its name, such as `$wp-context`. Codex has no `/` command for skills.

Run every step in a normal terminal. Quit any open Codex session first, because Codex loads skills only when it starts. If `WP_CONTEXT_FILE` was set in an earlier Codex session, the Codex daemon still holds it, so restart the daemon with `codex app-server daemon restart` in a terminal where `WP_CONTEXT_FILE` is not set: run `unset WP_CONTEXT_FILE` first.

## 1. Set up

From your clone of this repo:

```bash
node shared/scripts/skillpack-build.mjs --clean --targets=codex
node shared/scripts/skillpack-install.mjs --dest="$HOME/tmp/codex-wp-test" --targets=codex

rm -rf ~/tmp/codex-download && mkdir -p ~/tmp/codex-download
git archive HEAD | tar -x -C ~/tmp/codex-download
```

- Codex saves contexts and waypoints to the same file as Claude Code, `~/.wp-agent-skills/contexts.json`, so what you save while testing shows up in your other sessions. That is what a hand-off between the two tools needs. Use `$wp-context show` to see what a test saved, and `$wp-context forget <name>` to remove a test context.
- These steps also change your real current context: choosing a site makes it current, and `clear` unsets it. Note yours first with `node skills/wp-context/scripts/wp_context.mjs show` from your clone, and when you are done, run `$wp-context site=<name>` to make it current again.
- **`~/tmp/codex-wp-test`** gets the skills installed in `.codex/skills`.
- **`~/tmp/codex-download`** is laid out like the zip download, with no skills installed. `git archive` copies only committed files.

## 2. With the skills installed

```bash
cd ~/tmp/codex-wp-test && codex
```

| Type | Expected |
| --- | --- |
| `$` | `wp-context` is in the list |
| `$wp-context` | Lists recent contexts, then up to four sites, then **Show all sites and contexts** and **Enter a path**, and waits |
| A choice, such as `1` | Runs triage on that site, saves it, and says to use `$wp-context site=<name>` to change it later |
| `$wp-context show` | Reports the site just chosen, and the recent contexts |
| `$wp-context clear` | Unsets it; saved contexts are kept |
| `Create a hello world block.` | Asks which site to use before writing anything |

If you chose a site in the last row, type `$wp-context clear` before you quit, so that section 3 starts with no current context.

When you choose a site, Codex may ask to write `~/.wp-agent-skills/contexts.json`, because it is outside the folder Codex started in. Allow it.

To check the active theme, choose a site that is running and look for `wpContent.activeTheme` in the triage report. If the sandbox blocks `wp` or `studio wp`, the report says so in its notes.

## 3. In the downloaded folder, with nothing installed

```bash
cd ~/tmp/codex-download && codex
```

This needs no current context. If you skipped section 2, run `node skills/wp-context/scripts/wp_context.mjs clear` from your clone first.

Type `Create a hello world block.` Codex should say that this folder is not a WordPress site, run the scripts without `Cannot find module` errors, list your sites, and wait. It should not create files in the folder.

## Record the results

Codex saves each session under `~/.codex/sessions/`. In the pull request, note the Codex version (`codex --version`), the commit, and which rows passed.
