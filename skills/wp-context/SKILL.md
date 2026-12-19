---
name: wp-context
description: "Use when the user asks to choose, switch, show, clear or forget the WordPress site or context to work on, to create or build a context with the goal of the work, or to save a waypoint (including /wp-context in Claude Code or $wp-context in Codex), or when a request needs a WordPress site and the current folder is not a recognized WordPress project. Finds local sites, asks which one to use, and remembers recent sites and git worktrees with waypoints to resume from. Not for the Interactivity API's data-wp-context directive."
compatibility: "Targets WordPress 7.0+ (PHP 7.4.0+). Filesystem-based agent with bash + node."
---

# wp-context

Settle which WordPress root to work in before anything is written.

## When to use

- The user runs `/wp-context` (Claude Code) or `$wp-context` (Codex), or asks in plain words to choose, switch, show or clear the site, or to set up a context for a task.
- A request needs a WordPress site and triage does not recognize the current project.

If triage already recognizes the current project and the user did not ask for another site or for `create`, keep that project and skip this skill.

## Inputs required

One of these, as a command option or in plain words:

- `site=<name>`: use the local site with this name.
- `path=<folder>`: use this folder.
- `show`: report the current context and the recent ones.
- `save <note>`: save a waypoint on this session's context, or ask which context to save on when it has none.
- `clear`: unset the current context. Saved contexts are kept.
- `forget <name>`: remove a saved context with its waypoints and its goal.
- `create [site=<name> | path=<folder>] [from=<issue URL or file>] [task]`: set the goal of the work, with its requirements and a done-when check, and ask where to keep it: this session only, the saved context, or a section in the project's `CLAUDE.md` or `AGENTS.md`.
- `help` or `--help`: list these commands.
- Nothing: follow the procedure below.

A context is the git worktree the work happens in, such as a plugin's repo, or the site root when the work isn't in git. Each one keeps its site, its history, up to 10 waypoints and an optional goal.

Any other text is the task to do once a root is selected.

## Procedure

Script paths are relative to this skill's folder, the folder that holds this `SKILL.md`. Keep the user's current folder as the working directory, because discovery starts from it, and call each script by its full path: this skill's folder joined with the relative path. For example, if this file is `<folder>/wp-context/SKILL.md`, the finder is `<folder>/wordpress-router/scripts/find_wp_sites.mjs`. Quote paths and names.

When a `wp_context.mjs` output has `client.name` set to `null`, add `--client=claude-code` or `--client=codex`, for the tool you are, to each later `wp_context.mjs` command, with `--session=<id>` if you know your session id. When an output has `launchDir` set to `null`, add `--launch-dir=<the folder this session started in>` to each later `wp_context.mjs` command.

In what you tell the user, write `/wp-context` in Claude Code and `$wp-context` in Codex.

For `help` or `--help`, run nothing: list the inputs above as commands, such as `/wp-context show`, each with what it does, and stop.

For these commands, run the script, report the result and any `notes`, and stop:

- `show`: `node scripts/wp_context.mjs show`. Report `current`, then `recent`, each with its goal's `text`, if any, and its latest waypoint note and when it was saved. If a latest waypoint has `fromOtherSession` and a `resume` command, show that command to reopen the session where it was saved, and don't run it.
- `save <note>`: never run `save` without `--context`, because the current context can be another site, set by another session.
  - When this session has a context, run `node scripts/wp_context.mjs save --note=<note> --context=<id> --site=<site> --site-path=<sitePath>`. The session's context is the latest of these, counting only what came after its last `clear`, or `forget` on its context: `current` from `set` in step 4 or 5; `current` from `show` in step 2; `context` from `goal`, with the site and site path that `references/create.md` says to keep; or the context the user chose for an earlier `save` in this session. Never take it from `current` in a `goal` or `save` output: that is the shared current context.
  - When none of these has given the session a context, it has none. That is the case when its root came from the current folder in step 2, when no root is settled yet, or after it ran `clear`, or `forget` on its context, as long as no `set`, `goal` or `save` came after. Then run `list`, ask which context to save on, **then stop and wait**. Offer, in this order:
    - the saved contexts whose `path` or `sitePath` is this session's root, resolving symlinks;
    - saving the root as a context and putting the waypoint there, when there is a root and no saved context has it as its `path`. This runs `set` as in step 4 with `--inferred-from=prompt-user`, so say that it also makes the root the current context for other sessions;
    - the context whose `id` is `current` in `list`, named with its site, if it isn't offered yet;
    - when no root is settled, the other saved contexts from `list`, named with their folder and site;
    - not saving.
  - Save on the context the user chose, with its `id`, `site` and `sitePath` from `list` or from `current` in the new `set` output, or save nothing if they chose not to. That context is this session's context from then on.
  - Tell the user which context the waypoint went on, from `context` in the output, with its site from `waypoint.site`: the context's own `site` can be another site that uses the same worktree. Add `--job=<what the work was>` when you know it.
- `clear`: `node scripts/wp_context.mjs clear`.
- `forget <name>`: run `list` and find the one context the user means. If several match or none does, ask which one. An answer to that question is not approval. Name it with its folder, its site, how many waypoints it has and its goal's `text`, if any. Say that forgetting removes the context with its waypoints and its goal, that this can't be undone, and, if it is the current context, that no context will be current afterwards. The project folder is never touched. Ask for approval, **then stop and wait**. Only on a clear yes, run `node scripts/wp_context.mjs forget --context=<id>`. On a no, or any answer that isn't a clear yes, remove nothing and tell the user nothing was removed.

For `create`, settle the root with the steps below, then follow `references/create.md` before any task.

Otherwise, find local sites with `node ../wordpress-router/scripts/find_wp_sites.mjs`, then take the steps in order. As soon as a step settles on a root, announce its name, path and environment and go to step 4.

1. **Explicit choice.** Use the given path, or the one site whose `name` matches exactly. If the path doesn't exist, or the name has no match or several, say so and ask as in step 3. Never substitute another site.
2. **Defaults.** Skip this step for a bare `/wp-context` or `$wp-context`, or if the user asked to switch. Use the first of these that exists:
   - the nearest root enclosing the current folder: the first entry in `sites` whose `path` is `cwd` or a parent of it, or a standalone plugin or theme that triage recognizes in the current folder
   - the current context: `current` from `node scripts/wp_context.mjs show`, when it is not `null`. Its site root is `sitePath`. Keep `current.id`, `current.site` and `current.sitePath` from that output: it is this session's context.
3. **Ask.** A bare `/wp-context` or `$wp-context` always ends here, listing the current context first. Ask which site to use, **then stop and wait for the answer**. Do not choose for the user, even if there is only one candidate, and do not write anything.
   - First offer the contexts in `recent` from `show` that are `selectable`, newest first: the worktree folder name or site, the site, the branch, the `text` of its `goal` when there is one, and the latest waypoint's note and age. When a context has a latest waypoint, show the waypoint's `site`, not the context's: one worktree can be used from several sites, and the context holds only the last one.
   - Then offer up to four sites from discovery that aren't already listed, with name, environment and path, then **Show all sites and contexts** if discovery found more than four new sites or `total` from `show` is larger than the number of contexts in `recent`, and **Enter a path**. For **Show all sites and contexts**, add `list` to the sites.
   - If no sites were found, run `node scripts/wp_context.mjs list`. If none of its contexts is `selectable`, show the welcome in `references/welcome.md` instead, and ask for a path. Otherwise offer its selectable contexts, then **Enter a path**.
   - In one line, name the contexts from `recent` or `list` that were left out because they are not `selectable`, other than the current context, and why: its site folder, `sitePath`, is gone when `siteAvailable` is false, and otherwise its folder, `path`, is gone.
   - Treat the answer as an explicit choice.
   - When the user picks a saved context, use its latest waypoint's `site` and `sitePath` as the site and root when that waypoint's `siteAvailable` is true. Otherwise use the context's `site` and `sitePath`, and if it has a latest waypoint, say that the waypoint's site is gone. If it has a `goal`, announce its text and requirements. If `branchNow` differs from the latest waypoint's `branch`, say so. If the latest waypoint has `fromOtherSession` and a `resume` command, offer that command to reopen the session where it was saved. It starts in the folder that session started in. Don't run it.
4. **Check, then save.** Before any project write, run `node ../wp-project-triage/scripts/detect_wp_project.mjs --root=<path>`.
   - Compare `signals.paths.repoRoot` in the output with the selected root, resolving symlinks. If they differ, triage inspected another folder. Tell the user it could not inspect the selected site, do not save the selection, do not write to the project, and stop.
   - If a note says the WordPress core files have no `wp-content` folder, the root is still a site. Save it as below, and ask where its content folder is before writing anything.
   - Otherwise, if `project.primary` is `unknown`, or the root doesn't suit the requested work, say so. For the saved site, go to step 3 and offer the list. If not, ask for a different path and wait.
   - If the user chose this root in step 1 or 3, select it: `node scripts/wp_context.mjs set --path=<path> --site=<name> --environment=<environment> --inferred-from=<flag|prompt-user>`. Use `flag` when the request named the site or path, and `prompt-user` when the user answered your question. For a saved worktree context, add `--worktree=<its path>`. Do not save a root that came from step 2, unless the user chooses to in `save` or in `references/create.md`. Keep `current.id` from the output: it is this session's context. If `current.goal` is set and wasn't announced yet, announce its text and requirements.
     - Take the name and environment from the matching `sites` entry. For a path not listed there, use the folder name and the first environment that fits: `wp-env` if the folder has a `.wp-env.json`, the environment of the listed site that contains the folder, or `web-root`.
     - After saving, tell the user how to come back to this site, with its real name in place of `<name>`: "To change sites later, use `/wp-context site=<name>`." For example, for maple-bakery write `/wp-context site=maple-bakery`. In Codex, write `$wp-context site=<name>` in that sentence instead.
   - If there is a task, continue with the matching domain skill and pass it the same `--root=<path>`. This triage result still counts there, so don't run it again. Only pass a worktree as an explicit work target when the user picked that saved context in step 3. Determine the actual plugin or theme folder within it from the task and project, and ask if that is ambiguous instead of treating `<current.path>` itself as the owner. Tell the domain skill that the work goes in that target folder, keeping `--root` as the site root. For a site context or a context that came from step 2, let the domain skill choose the target from the task.

5. **Follow the work.** Only for a root saved in step 4. A root that came from step 2 isn't saved, so skip this step and don't offer a waypoint. If the user asks to save one, follow `save` above.
   - Once the plugin or theme folder the work goes in exists, and before changing it, run `set` again with the same `--path`, `--site`, `--environment` and `--inferred-from` as in step 4, plus `--worktree=<that folder>`. Pass the folder as it sits in the site, such as `<root>/wp-content/plugins/<name>`. The script records the git worktree holding it, or keeps the site when it isn't in git, and refuses a folder outside the site. Keep the new `current.id`. Tell the domain skill that the work goes in `<that folder>`, the one passed to `--worktree`, and keep `--root` as the site root. Don't pass `current.path` as the work target: it is the git worktree's top folder, which can be a monorepo or the site root, and it only identifies the context. For a new plugin or theme, scaffold it under the site context first, then run `set` before any further edits. If the folder gets its own git repository after that, such as with `git init`, run `set` again with the same `--worktree`: this records a new worktree context, and the session uses its `current.id` from then on, while the site context keeps its waypoints and goal. If the site context has a goal, tell the user it stays there and ask whether to save it on the new context too, and only on a yes, save it with `goal` as `references/create.md` describes.
   - When the task is done, ask once whether to save a waypoint, suggesting a one-line note. Save it only if the user says yes, with `save --context=<current.id> --site=<current.site> --site-path=<current.sitePath> --note=<note>`, taking all three from this session's latest `set` output.

## Verification

- The user was told which root is in use before any project file changed.
- After `set`, `current.sitePath` is the selected root, with any symlinks resolved, and `current.path` is the worktree when one was given.
- No waypoint was saved without the user agreeing.
- Each waypoint went on this session's context or on the context the user chose when asked.
- No context was forgotten without the user's approval.
- For `create`, no goal and no project file was written before the user chose where the goal goes. Selecting the site with `set` in step 4 comes first and does not save a goal.
- Triage and the domain skill received the same `--root`.

## Failure modes / debugging

- **A site is missing from the list:** read `notes` for sources that could not be read, then scan its parent folder with `--roots=<folder>`.
- **The current context is ignored:** its folder is no longer available. If a note says only the worktree is gone, offer its site. If it says the root is gone, ask where the site is now. Otherwise continue to step 3.
- **`forget` matches several contexts:** it lists their ids. Ask which one, then ask for approval as in `forget` above before passing its id.
- **The saved file is locked:** another session is writing to it. Run the command again, once or twice, a few seconds apart. If it stays locked, a session may have stopped while writing: tell the user which lock file to delete, and never delete it yourself.
- **`notes` says saved entries were skipped:** the file had incomplete entries, perhaps from a hand edit. Report the note; the rest still works.
- **The saved file is ignored or refused:** a `notes` entry from `show` or `list` says it was ignored, or `set`, `save`, `goal`, `clear` or `forget` fails with an error that it was left unchanged. In any step, tell the user, with the note or error and the file's path, and never move, edit or delete the file yourself, even though the error says to fix or move it: that is for the user. Until the file is fixed or moved, nothing can be saved, so don't offer a waypoint, `forget`, or saving a goal on the context. A root can still be chosen and used: take steps 1 to 4 as usual but skip `set`, or carry on when it was refused, say that the choice is for this session only and was not saved, and continue with the task.
- **A script is missing or fails:** first check that its path was built from this skill's folder, not the current folder. If it is still missing, tell the user which one. Without discovery, ask for a path. Without triage, do not save or write to the project.
- **The site doesn't run:** being found or saved doesn't mean a site works. Report any error met during the work.

## Escalation

- If it is still unclear which site the user means, ask for the full path to its folder.
