---
name: wordpress-router
description: "Use when a WordPress request is vague or spans several areas (\"I have a WordPress site...\", work across a plugin and a theme, or an unfamiliar codebase) and you need to classify the project and choose the right workflow or skill. For a clear block, plugin, theme, pattern or REST API task, use that skill directly; to choose or switch sites, use wp-context."
compatibility: "Targets WordPress 7.0+ (PHP 7.4.0+). Filesystem-based agent with bash + node. Some workflows require WP-CLI."
---

# WordPress Router

## When to use

Use this skill when the request is vague, spans plugin and theme work, or doesn't match one domain skill, to:

- identify what kind of WordPress codebase this is (plugin vs theme vs block theme vs WP core checkout vs full site),
- pick the right workflow and guardrails,
- delegate to the most relevant domain skill(s).

## Inputs required

- Project root: the user's current folder, or the folder they named.
- The user’s intent (what they want changed) and any constraints (WP version targets, WP.com specifics, release requirements).

## Procedure

1. Run the project triage script (script paths are relative to this skill's folder):
   - `node ../wp-project-triage/scripts/detect_wp_project.mjs --root=<project root>`
2. If `project.primary` is `unknown`, `signals.isAgentSkillsLibrary` is true, or the user asked for another site, write nothing yet. For work that needs a site, follow `../wp-context/SKILL.md` to settle which one, then continue with the root it selected.
3. Read the triage output and classify:
   - primary project kind(s),
   - tooling available (PHP/Composer, Node, @wordpress/scripts),
   - tests present (PHPUnit, Playwright, wp-env),
   - any version hints.
4. Route to domain workflows based on user intent + repo kind, passing on the same `--root`:
   - For the decision tree, read: `references/decision-tree.md`.
5. Apply guardrails before making changes:
   - Confirm any version constraints if unclear.
   - Prefer the repo’s existing tooling and conventions for builds/tests.

## Verification

- Re-run the triage script if you create or restructure significant files.
- Run the repo’s lint/test/build commands that the triage output recommends (if available).

## Failure modes / debugging

- If triage reports `kind: unknown` but the user says this is the right folder, inspect:
  - root `composer.json`, `package.json`, `style.css`, `block.json`, `theme.json`, `wp-content/`.
- If the repo is huge, consider narrowing scanning scope or adding ignore rules to the triage script.

## Escalation

- If routing is ambiguous, ask one question:
  - “Is this intended to be a WordPress plugin, a theme (classic/block), or a full site repo?”
