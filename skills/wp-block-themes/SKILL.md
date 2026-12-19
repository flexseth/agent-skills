---
name: wp-block-themes
description: "Use when developing WordPress block themes: theme.json (global settings/styles), templates and template parts, patterns, style variations, and Site Editor troubleshooting (style hierarchy, overrides, caching)."
compatibility: "Targets WordPress 7.0+ (PHP 7.4.0+). Filesystem-based agent with bash + node. Some workflows require WP-CLI."
---

# WP Block Themes

## When to use

Use this skill for block theme work such as:

- editing `theme.json` (presets, settings, styles, per-block styles)
- adding or changing templates (`templates/*.html`) and template parts (`parts/*.html`)
- adding patterns (`patterns/*.php`) and controlling what appears in the inserter
- adding style variations (`styles/*.json`)
- debugging “styles not applying” / “editor doesn’t reflect theme.json”

## Inputs required

- Repo root and which theme is targeted (theme directory if multiple exist).
- Target WordPress version range (theme.json version and features vary by core version).
- Where the issue manifests: Site Editor, post editor, frontend, or all.

## Procedure

### 0) Find where the work goes

Script paths are relative to this skill's folder. `<project root>` is the user's current folder, or the folder they named.

1. Run triage:
   - `node ../wp-project-triage/scripts/detect_wp_project.mjs --root=<project root>`
2. If `project.primary` is `unknown`, `signals.isAgentSkillsLibrary` is true, or the user named another site, **write nothing yet**. Follow `../wp-context/SKILL.md` to settle which site to use, then continue here with the root it selected. If that skill isn't installed, ask for the path to the site. Skip this only if the user explicitly asked for a new project in this folder.
3. If the triage script is missing or fails, tell the user, then inspect by hand: core files, `wp-content/plugins/`, `wp-content/themes/`, existing `block.json` files and `package.json`.
4. On a full site (`wp-site`), choose the target before changing code: the theme the user named, otherwise the active theme (`wpContent.activeTheme`). `wpContent.themes[].isBlockTheme` says which themes are block themes. Confirm with the user before changing a theme that gets updates from its author. Never edit `wp-includes/` or `wp-admin/`. If the target is unclear, ask one question. In a wp-env project (`wp-env`), the target is one of the folders listed in `wpEnv`: the one the user named, otherwise the one that clearly owns the work. If none fits, ask.
5. Detect theme roots + key folders:
   - `node scripts/detect_block_themes.mjs --root=<project root>`
   - It lists each folder that has a `theme.json`, and each block theme that has none. For a theme without one, `themeJson` is null and `hasThemeJson` is false.
6. If multiple themes exist, pick one and scope all changes to that theme root.

Tell the user which target you chose, and about any step here that you skipped or could not run.

### 1) Create a new block theme (if needed)

If you are creating a new block theme from scratch (or converting a classic theme):

- Prefer starting from a known-good scaffold (or exporting from a WP environment) rather than guessing file layout.
- Be explicit about the minimum supported WordPress version because `theme.json` schema versions differ.

Read:
- `references/creating-new-block-theme.md`

After creating the theme root, re-run `detect_block_themes` and continue below.

### 2) Confirm theme type and override expectations

- A block theme has `templates/index.html` (or the older `block-templates/index.html`), in its own folder or, for a child theme, in its parent theme's folder. This is the test WordPress uses (`isBlockTheme` in the reports of triage and `detect_block_themes`).
  - `theme.json` is optional in a block theme, and a classic theme can have one too.
  - `parts/` alone does not make a block theme: classic themes can use template parts.
- Remember the style hierarchy:
  - core defaults → theme.json → child theme → user customizations
  - user customizations can make theme.json edits appear “ignored”

Read:
- `references/debugging.md` (style hierarchy + fastest checks)

### 3) Make `theme.json` changes safely

Decide whether you are changing:

- **settings** (what the UI allows): presets, typography scale, colors, layout, spacing
- **styles** (how it looks by default): CSS-like rules for elements/blocks

Read:
- `references/theme-json.md`

### 4) Templates and template parts

- Templates live under `templates/` and are HTML.
- Template parts live under `parts/` and must not be nested in subdirectories.

Read:
- `references/templates-and-parts.md`

### 5) Patterns

Prefer filesystem patterns under `patterns/` when you want theme-owned patterns.

Read:
- `references/patterns.md`

### 6) Style variations

Style variations are JSON files under `styles/`. Note: once a user picks a style variation, that selection is stored in the DB, so changing the file may not “update what the user sees” automatically.

Read:
- `references/style-variations.md`

## Verification

- Site Editor reflects changes where expected (Styles UI, templates, patterns).
- Frontend renders with expected styles.
- If styles aren’t changing, confirm whether user customizations override theme defaults.
- Run the repo’s build/lint scripts if assets are involved (fonts, custom JS/CSS build).

## Failure modes / debugging

Start with:

- `references/debugging.md`

Common issues:

- wrong theme root (editing an inactive theme)
- user customizations override your defaults
- invalid `theme.json` shape/typos prevent application
- templates/parts in wrong folders (or nested parts)

## Escalation

If upstream behavior is unclear, consult canonical docs:

- Theme Handbook and Block Editor Handbook for `theme.json`, templates, patterns, and style variations.
