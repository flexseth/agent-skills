# Agent Skills for WordPress

This repository is a library of skills for AI agents. **It is not a WordPress project.**

## If the user wants WordPress work

This covers any request for a block, plugin, theme, pattern, endpoint or site change. Never create those files in this folder: WordPress will not load them from here.

1. **Find their site.** Follow `skills/wp-context/SKILL.md`. Run its scripts from this folder:
   - `node skills/wordpress-router/scripts/find_wp_sites.mjs` lists local WordPress sites.
   - `node skills/wp-context/scripts/wp_context.mjs show` shows the current context and the recent ones.
   - `node skills/wp-project-triage/scripts/detect_wp_project.mjs --root="<full path to the site>"` checks the chosen site.

   Ask which site to use, and write nothing until the user has chosen.
2. **Do the work there.** Follow the matching `skills/<name>/SKILL.md`, or `skills/wordpress-router/SKILL.md` if it isn't clear which one fits. Script paths in a `SKILL.md` are relative to that skill's folder: from this folder, `../wp-project-triage/scripts/detect_wp_project.mjs` in `skills/wp-block-development/SKILL.md` is `skills/wp-project-triage/scripts/detect_wp_project.mjs`. Pass `--root=<path to the site>` to every script that inspects a project.
3. **Offer to install the skills in their site,** so they load without this folder next time. Run this from this folder, and only if the user agrees, because it writes to their site:

   `node shared/scripts/skillpack-build.mjs --clean && node shared/scripts/skillpack-install.mjs --dest="<full path to the site>" --targets=claude`

   Use the target for their tool: `claude`, `codex`, `vscode` or `cursor`.

## If the user wants to change this repository

- Read `CONTRIBUTING.md` and `docs/authoring-guide.md` first.
- Run `node shared/scripts/validate-skills.mjs` before you finish.
