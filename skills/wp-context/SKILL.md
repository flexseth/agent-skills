---
name: wp-context
description: "Use when the user asks to choose, switch, show or clear the WordPress site to work on (including /wp-context in Claude Code or $wp-context in Codex), or when a request needs a WordPress site and the current folder is not a recognized WordPress project. Finds local sites, asks which one to use, and remembers the choice. Not for the Interactivity API's data-wp-context directive."
compatibility: "Targets WordPress 7.0+ (PHP 7.4.0+). Filesystem-based agent with bash + node."
---

# wp-context

Settle which WordPress root to work in before anything is written.

## When to use

- The user runs `/wp-context` (Claude Code) or `$wp-context` (Codex), or asks in plain words to choose, switch, show or clear the site.
- A request needs a WordPress site and triage does not recognize the current project.

If triage already recognizes the current project and the user did not ask for another site, keep that project and skip this skill.

## Inputs required

One of these, as a command option or in plain words:

- `site=<name>`: use the local site with this name.
- `path=<folder>`: use this folder.
- `show`: report the saved site.
- `clear`: forget the saved site.
- Nothing: follow the procedure below.

Any other text is the task to do once a root is selected.

## Procedure

Script paths are relative to this skill's folder, the folder that holds this `SKILL.md`. Keep the user's current folder as the working directory, because discovery starts from it, and call each script by its full path: this skill's folder joined with the relative path. For example, if this file is `<folder>/wp-context/SKILL.md`, the finder is `<folder>/wordpress-router/scripts/find_wp_sites.mjs`. Quote paths and names.

In what you tell the user, write `/wp-context` in Claude Code and `$wp-context` in Codex.

For `show` or `clear`, run `node scripts/wp_context.mjs show` or `node scripts/wp_context.mjs clear`, report `current` and any `notes`, and stop.

Otherwise, find local sites with `node ../wordpress-router/scripts/find_wp_sites.mjs`, then take the steps in order. As soon as a step settles on a root, announce its name, path and environment and go to step 4.

1. **Explicit choice.** Use the given path, or the one site whose `name` matches exactly. If the path doesn't exist, or the name has no match or several, say so and ask as in step 3. Never substitute another site.
2. **Defaults.** Skip this step if the user asked to switch. Use the first of these that exists:
   - the nearest root enclosing the current folder: the first entry in `sites` whose `path` is `cwd` or a parent of it, or a standalone plugin or theme that triage recognizes in the current folder
   - the saved site: `current` from `node scripts/wp_context.mjs show`, when it is not `null`
3. **Ask.** A bare `/wp-context` or `$wp-context` with no enclosing project and no valid saved site always ends here. Ask which site to use, **then stop and wait for the answer**. Do not choose for the user, even if there is only one candidate, and do not write anything.
   - Offer up to four sites with name, environment and path, then **Show all sites** if there are more, and **Enter a path**.
   - If no sites were found, show the welcome below instead.
   - Treat the answer as an explicit choice.
4. **Check, then save.** Before any project write, run `node ../wp-project-triage/scripts/detect_wp_project.mjs --root=<path>`.
   - Compare `signals.paths.repoRoot` in the output with the selected root, resolving symlinks. If they differ, triage inspected another folder. Tell the user it could not inspect the selected site, do not save the selection, do not write to the project, and stop.
   - If a note says the WordPress core files have no `wp-content` folder, the root is still a site. Save it as below, and ask where its content folder is before writing anything.
   - Otherwise, if `project.primary` is `unknown`, or the root doesn't suit the requested work, say so. For the saved site, go to step 3 and offer the list. If not, ask for a different path and wait.
   - If the user chose this root in step 1 or 3, save it: `node scripts/wp_context.mjs set --path=<path> --site=<name> --environment=<environment> --inferred-from=<flag|prompt-user>`. Use `flag` when the request named the site or path, and `prompt-user` when the user answered your question. Do not save a root that came from step 2.
     - Take the name and environment from the matching `sites` entry. For a path not listed there, use the folder name and the first environment that fits: `wp-env` if the folder has a `.wp-env.json`, the environment of the listed site that contains the folder, or `web-root`.
     - After saving, tell the user: "To change sites later, use `/wp-context site=<name>`." In Codex, write `$wp-context site=<name>` in that sentence instead.
   - If there is a task, continue with the matching domain skill and pass it the same `--root=<path>`. This triage result still counts there, so don't run it again.

Welcome, when no sites were found. In Codex, write `$wp-context` wherever it says `/wp-context`:

> Welcome to WordPress Agent Skills! These skills need a WordPress site to work on, and I couldn't find one on this computer.
>
> New to WordPress? Studio is the easiest way to create a local site: https://wordpress.studio
>
> Already have a site? Give me the path to its folder.
>
> Once you have a site:
> - `/wp-context` finds your local sites and asks which one to use
> - `/wp-context site=<name>` or `/wp-context path=<folder>` goes straight to one
> - `/wp-context show` tells you which site is saved, and `/wp-context clear` forgets it
>
> You can also ask in plain words, such as "switch to my demo site".

## Verification

- The user was told which root is in use before any project file changed.
- After a save, `current.path` in the `set` output is the selected root, with any symlinks resolved.
- Triage and the domain skill received the same `--root`.

## Failure modes / debugging

- **A site is missing from the list:** read `notes` for sources that could not be read, then scan its parent folder with `--roots=<folder>`.
- **The saved site is ignored:** its folder is no longer available. Continue to step 3.
- **A script is missing or fails:** first check that its path was built from this skill's folder, not the current folder. If it is still missing, tell the user which one. Without discovery, ask for a path. Without triage, do not save or write to the project.
- **The site doesn't run:** being found or saved doesn't mean a site works. Report any error met during the work.

## Escalation

- If it is still unclear which site the user means, ask for the full path to its folder.
