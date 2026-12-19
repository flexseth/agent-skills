---
name: wp-project-triage
description: "Use when you need a deterministic inspection of a WordPress repository (plugin/theme/block theme/WP core/Gutenberg/full site) including tooling/tests/version hints, and a structured JSON report to guide workflows and guardrails."
compatibility: "Targets WordPress 7.0+ (PHP 7.4.0+). Filesystem-based agent with bash + node. Some workflows require WP-CLI."
---

# WP Project Triage

## When to use

Use this skill to quickly understand what kind of WordPress repo you’re in and what commands/conventions to follow before making changes.

## Inputs required

- Project root: the current folder, or another folder passed as `--root=<path>`.

## Procedure

1. Run the detector (prints JSON to stdout):
   - `node scripts/detect_wp_project.mjs --root=<project root>` (the script path is relative to this skill's folder)
2. If you need the exact output contract, read:
   - `references/triage.schema.json`
3. Use the report to select workflow guardrails:
   - project kind(s)
   - PHP/Node tooling present
   - tests present
   - version hints and sources
4. On a full site (`wp-site`), choose where the work goes before writing code:
   - `wpContent` lists each plugin and theme, and the active theme when WP-CLI can tell.
   - `recommendations.blocks.owners` lists the plugins and themes that contain blocks. `recommendations.notes` names must-use plugins that contain blocks. A plugin or theme the user named comes first, even if it has no blocks yet. Otherwise, if none of these clearly owns the new block, use `defaultTarget`.
   - Don't use `isBlockPlugin` or the `uses*` signals for this. They cover the whole site, including WordPress core.
   - To tell a block theme from a classic one, use `wpContent.themes[].isBlockTheme`, not `signals.isBlockTheme`. Both follow WordPress: a block theme has `templates/index.html` (or the older `block-templates/index.html`) in its own folder or its parent theme's. `theme.json` and `parts/` don't make a block theme. The signal describes only a theme in the root folder, so on a site it is false.
5. In a wp-env project (`wp-env`), `wpEnv.plugins` and `wpEnv.themes` list the folders that `.wp-env.json` maps into WordPress. The work goes in one of them.
6. Run WP-CLI commands with `signals.wpCliCommand` (`studio wp` on a WordPress Studio site).
7. Tell the user about anything in `recommendations.notes` that affects the task.
8. If the report is missing signals you need, update the detector rather than guessing.

## Verification

- The JSON should parse and include: `project.kind`, `signals`, `wpContent` (null without a `wp-content` folder), and `tooling`.
- Re-run after changes that affect structure/tooling (adding `theme.json`, `block.json`, build config).

## Failure modes / debugging

- If it reports `unknown`, check whether `--root` is the project root. If `signals.isAgentSkillsLibrary` is true, it inspected this skills library: ask the user where their site is and pass that folder as `--root`.
- If `wpContent.activeTheme` is null, a note says why. Ask the user which theme is active if it matters.
- On a full site, triage asks WP-CLI which theme is active (`wp option get stylesheet`). The query only reads, but WP-CLI has to load WordPress to answer it, so the site's `wp-config.php`, drop-ins and must-use plugins run, and they can change files or the database. It doesn't ask on a multisite network, where each site can have its own theme.
- If scanning is slow, add/extend ignore directories in the script.

## Escalation

- If triage could not inspect the folder the user named, because `signals.paths.repoRoot` is a different folder, say so and ask for the right path. Don't continue with the other folder.
- If the report contradicts what the user says about the project, such as its active theme or WordPress version, ask before relying on either.
