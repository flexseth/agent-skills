# Authoring guide (AI-assisted)

This repo is built for **AI-assisted authoring** with **deterministic guardrails**.

## Golden rules

- Keep `SKILL.md` short and procedural; push depth into `references/` and scripts.
- Prefer deterministic scripts for anything the agent would otherwise “guess” (repo detection, version checks, lint/test command discovery).
- Don’t add a new skill without at least one scenario in `eval/scenarios/`.
- Keep file references 1 hop from `SKILL.md` (avoid deep chains).
- Include a `compatibility:` frontmatter line matching `docs/compatibility-policy.md`.

## Workflow: draft → harden → ship

1. **Find where the work goes**
   - Domain skills inspect the project themselves, in step 0 of their Procedure, and hand off to `wp-context` when no WordPress project is found. Start from `skills/wordpress-router/SKILL.md` only for vague or cross-cutting requests.
2. **Collect inputs**
   - What repo type(s) does triage detect?
   - What WP/PHP/Node versions are targeted (if known)?
   - What tooling exists (Composer, @wordpress/scripts, PHPUnit, Playwright, wp-env)?
3. **Draft the skill (AI-assisted)**
   - Write `SKILL.md` as a checklist/procedure with explicit “Verification” and “Failure modes”.
   - Keep examples short; link to topic references when needed.
4. **Add deterministic helpers**
   - If the skill depends on detection (versions, project layout, build system), add a script under `scripts/`.
5. **Add evaluation scenario(s)**
   - Add at least 1 JSON scenario under `eval/scenarios/` describing expected behavior.
6. **Validate**
   - Run `node shared/scripts/validate-skills.mjs` for skill metadata and triage-report checks.
   - Run the relevant scenarios manually and report the results in the pull request. This repository does not yet include an automated eval runner.
   - Optionally validate frontmatter using `skills-ref validate` (see `docs/upstream-sync.md` for CI guidance).

## Scripts and paths

- Write paths in `SKILL.md` relative to the skill's own folder: `scripts/x.mjs`, `references/y.md`. Skills are installed in different places, so never write `skills/<name>/...`.
- To use another skill's script, write `../<other-skill>/scripts/x.mjs`. `skillpack-install.mjs --skills=...` installs the skills a chosen skill refers to.
- Every script that inspects a project takes `--root=<path>` and defaults to the current folder. A missing folder is an error; never fall back to the current folder silently.
- Use Node's built-in modules only, and print a JSON report on stdout.
- `validate-skills.mjs` rejects paths that only work from this repo's root, and references to files that don't exist.

## Files outside `skills/`

- `AGENTS.md` at the repo root, loaded by `CLAUDE.md`, is for agents started in a downloaded copy of this repo. It tells them this is a skills library, not a WordPress project.
- `wp-context` is the only skill that keeps state: saved contexts, their history, waypoints and briefs, in `~/.wp-agent-skills/contexts.json` (or the file named by `WP_CONTEXT_FILE`). Only `wp_context.mjs` reads or writes that file. The file has a `version`, and the script reads only its own version: it reports any other file and leaves it unchanged. Bump the version and add a migration only when a released version changes the format. It is per user because it has to outlast the folder the agent started in. Don't add other state without a similar reason.

## Scaffolding a new skill

Use the scaffold script to create a minimal, spec-compliant starting point:

- `node shared/scripts/scaffold-skill.mjs <skill-name> "<description>"`

## “Skill generation” prompt template (recommended)

When using an LLM to draft a skill, provide:

- The repo triage JSON output
- The user’s task statement(s)
- Any version constraints and non-goals
- The required sections: When to use, Inputs required, Procedure, Verification, Failure modes, Escalation

Then ask the model to output:

1. `skills/<skill-name>/SKILL.md`
2. Any `references/*.md` files it mentions
3. Any `scripts/*` stubs needed for deterministic checks
4. One scenario JSON file under `eval/scenarios/`

## Suggested initial domain skills (v1)

See `docs/skill-set-v1.md`.
