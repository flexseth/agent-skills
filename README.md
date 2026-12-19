# Agent Skills for WordPress

**Teach AI coding assistants how to build WordPress the right way.**

Agent Skills are portable bundles of instructions, checklists, and scripts that help AI assistants (Claude, Copilot, Codex, Cursor, etc.) understand WordPress development patterns, avoid common mistakes, and follow best practices.

> **AI Authorship Disclosure:** These skills were generated using GPT-5.2 Codex (High Reasoning) from official Gutenberg and WordPress documentation, then reviewed and edited by WordPress contributors. We tested skills with AI assistants and iterated based on results. This is v1, and skills will improve as the community uses them and contributes fixes. See [docs/ai-authorship.md](docs/ai-authorship.md) for details. ([WordPress AI Guidelines](https://make.wordpress.org/ai/handbook/ai-guidelines/))

## Already downloaded it?

This folder is a library, so your AI assistant won't load the skills just because they are on your computer. You need [Node.js](https://nodejs.org/) for these steps.

**Install the skills in your WordPress site.** From this folder, run:

```bash
node shared/scripts/skillpack-build.mjs --clean
node shared/scripts/skillpack-install.mjs --dest="/full/path/to/your site" --targets=claude
```

Keep the quotes, because some paths contain spaces, such as `Local Sites`. Change `claude` to match your tool: `codex` (OpenAI Codex), `vscode` (VS Code / GitHub Copilot) or `cursor`. Then start your assistant in the site's folder and ask for what you want to build. In Codex, you can also run a skill by typing `$` and its name, such as `$wp-context`.

**Or try them in Claude Code without installing.** From your site's folder, run:

```bash
claude --plugin-dir "/full/path/to/agent-skills"
```

The skills load for that session only.

**Not sure where your site is?** Start your assistant in this folder and ask for what you want. [AGENTS.md](AGENTS.md) tells it to find your local sites and ask which one to use.

Keep this folder out of your site's `wp-content` folder. WordPress doesn't use it there.

## Why Agent Skills?

AI coding assistants are powerful, but they often:
- Generate outdated WordPress patterns (pre-Gutenberg, pre-block themes)
- Miss critical security considerations in plugin development
- Skip proper block deprecations, causing "Invalid block" errors
- Ignore existing tooling in your repo

Agent Skills solve this by giving AI assistants **expert-level WordPress knowledge** in a format they can actually use.

## Available Skills

| Skill | What it teaches |
|-------|-----------------|
| **wordpress-router** | Classifies WordPress repos and routes to the right workflow |
| **wp-project-triage** | Detects project type, tooling, and versions automatically |
| **wp-context** | Finds local WordPress sites, asks which one to use, and remembers the choice |
| **wp-block-development** | Gutenberg blocks: `block.json`, attributes, rendering, deprecations |
| **wp-block-themes** | Block themes: `theme.json`, templates, patterns, style variations |
| **wp-plugin-development** | Plugin architecture, hooks, settings API, security |
| **wp-rest-api** | REST API routes/endpoints, schema, auth, and response shaping |
| **wp-interactivity-api** | Frontend interactivity with `data-wp-*` directives and stores |
| **wp-abilities-api** | Capability-based permissions and REST API authentication |
| **wp-ability-development** | Design and review ability schemas, CRUD behavior, and permissions |
| **wp-abilities-audit** | Audit a plugin's REST surface and propose Abilities API registrations |
| **wp-abilities-verify** | Verify a plugin's Abilities API registrations against their declared annotations |
| **wp-wpcli-and-ops** | WP-CLI commands, automation, multisite, search-replace |
| **wp-performance** | Profiling, caching, database optimization, Server-Timing |
| **wp-phpstan** | PHPStan static analysis for WordPress projects (config, baselines, WP-specific typing) |
| **wp-playground** | WordPress Playground routing, CLI runs, browser previews, and snapshots |
| **wpds** | WordPress Design System |
| **wp-plugin-directory-guidelines** | WordPress Plugin Directory Guidelines |
| **blueprint** | WordPress Playground Blueprints for declarative environment setup |
| **wp-env** | Local WordPress development with `@wordpress/env`: setup, configuration, WP-CLI, Xdebug, troubleshooting |

## How It Works

Each skill is a self-contained folder with instructions, references, and optional scripts:

```
skills/wp-block-development/
├── SKILL.md              # Main instructions (when to use, procedure, verification)
├── references/           # Deep-dive docs on specific topics
│   ├── block-json.md
│   ├── deprecations.md
│   └── ...
└── scripts/              # Deterministic helpers (detection, validation)
    └── list_blocks.mjs
```

When you ask your AI assistant to work on WordPress code, it reads these skills and follows the documented procedures rather than guessing.


## Global vs. Project Scope

Skills can be installed in two scopes:

**Global** — installed in your home directory (e.g. `~/.claude/skills/`, `~/.cursor/skills/`).
- Available across **all** your projects automatically.
- Best for individual developers who want WordPress knowledge in every repo.

**Project** — installed inside a repository (e.g. `.claude/skills/`, `.github/skills/`, `.cursor/skills/`).
- Available only within **that specific project**.
- Can be committed to version control so the entire team benefits.

You can use both at the same time. When a skill exists in both scopes, the project-level version is used.

## Quick Start

The fastest way to install a skill is with a single command:

```bash
npx skills add WordPress/agent-skills --skill wp-plugin-development
```

To see all available skills:

```bash
npx skills add WordPress/agent-skills --list
```

To install multiple skills at once:

```bash
npx skills add WordPress/agent-skills --skill wp-plugin-development wp-abilities-api wp-playground
```

#### Choosing a scope

`npx skills add` asks to choose the skill **project-scoped**, selecting the local scope on which the skills are installed in the local project; it can be stored at the repository (e.g. `.claude/skills/`, `.cursor/skills/`) — so the skills can be committed to version control and shared with your team.

Installing **globally** makes the skill available to your user (across **all** your projects). Adding the `-g` / `--global` flag, it will install your skill with global scope:

```bash
npx skills add WordPress/agent-skills --skill wp-plugin-development --global
```

### Install globally for Claude Code

```bash
# Clone agent-skills
git clone https://github.com/WordPress/agent-skills.git
cd agent-skills

# Build the distribution
node shared/scripts/skillpack-build.mjs --clean

# Install all skills globally (available across all projects)
node shared/scripts/skillpack-install.mjs --global

# Or install specific skills only
node shared/scripts/skillpack-install.mjs --global --skills=wp-playground,wp-block-development
```

This installs skills to `~/.claude/skills/` where Claude Code will automatically discover them.

### Install into your repo

```bash
# Clone agent-skills
git clone https://github.com/WordPress/agent-skills.git
cd agent-skills

# Build the distribution
node shared/scripts/skillpack-build.mjs --clean

# Install into your WordPress project
node shared/scripts/skillpack-install.mjs --dest=../your-wp-project --targets=codex,vscode,claude,cursor
```

This copies skills into:
- `.codex/skills/` for OpenAI Codex
- `.github/skills/` for VS Code / GitHub Copilot
- `.claude/skills/` for Claude Code (project-level)
- `.cursor/skills/` for Cursor (project-level)

Antigravity is opt-in for project-level installs. To also copy skills into `.agents/skills/`, include `antigravity` when building and installing:

```bash
node shared/scripts/skillpack-build.mjs --clean --targets=codex,vscode,claude,cursor,antigravity
node shared/scripts/skillpack-install.mjs --dest=../your-wp-project --targets=codex,vscode,claude,cursor,antigravity
```

### Install globally for Cursor

```bash
node shared/scripts/skillpack-install.mjs --targets=cursor-global
```

This installs skills to `~/.cursor/skills/` where Cursor will discover them.

### Install globally for Antigravity

```bash
node shared/scripts/skillpack-build.mjs --clean --targets=antigravity
node shared/scripts/skillpack-install.mjs --targets=antigravity-global
```

This installs skills to `~/.gemini/antigravity/skills/` where Antigravity will discover them.

### Available options

```bash
# List available skills
node shared/scripts/skillpack-install.mjs --list

# Dry run (preview without installing)
node shared/scripts/skillpack-install.mjs --global --dry-run

# Install specific skills to a project (e.g. Claude + Cursor)
node shared/scripts/skillpack-install.mjs --dest=../my-repo --targets=claude,cursor --skills=wp-wpcli-and-ops
```

### Manual installation

Copy **all** the folders inside `skills/` into your assistant's skills folder, such as `.claude/skills/`, `.codex/skills/`, `.github/skills/` or `.cursor/skills/`. Keep them side by side: the skills use each other's scripts, so one copied on its own can miss steps.

## Compatibility

- **WordPress 7.0+** (PHP 7.4.0+)
- Works with any AI assistant that supports project-level instructions

## Contributing

**We welcome contributions!** This project is a great way to share your WordPress expertise—you don't need to be a coding wizard. Most skills are written in Markdown, focusing on clear procedures and best practices.

See [CONTRIBUTING.md](CONTRIBUTING.md) for details on how to get started.

Quick commands:

```bash
# Scaffold a new skill
node shared/scripts/scaffold-skill.mjs <skill-name> "<description>"

# Validate skills
node shared/scripts/validate-skills.mjs
```

This command validates skill metadata and the project-triage report. It does not execute the scenarios under `eval/scenarios/`; those currently require manual evaluation.

## Maintainers

Maintainers for this repo are [Brandon Payton (@brandonpayton)](https://github.com/brandonpayton), [Bero (@bgrgicak)](https://github.com/bgrgicak), [Jason Adams (@JasonTheAdams)](https://github.com/JasonTheAdams), [Jeffrey Paul (@jeffpaul)](https://github.com/jeffpaul), [Jonathan Bossenger (@jonathanbossenger)](https://github.com/jonathanbossenger), [Mikey Arce (@mikeyarce)](https://github.com/mikeyarce), and [Tammie Lister (@karmatosed)](https://github.com/karmatosed); all can be reached using the [@WordPress/agent-skills-maintainers](https://github.com/orgs/WordPress/teams/agent-skills-maintainers) team.

## Documentation

- [Authoring Guide](docs/authoring-guide.md) - How to create and improve skills
- [Principles](docs/principles.md) - Design philosophy
- [Packaging](docs/packaging.md) - Build and distribution
- [Testing in Codex](docs/testing-in-codex.md) - Run the skills in Codex by hand
- [Compatibility Policy](docs/compatibility-policy.md) - Version targeting

## License

GPL-2.0-or-later
