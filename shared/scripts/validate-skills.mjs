import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

function readUtf8(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

function listSkillDirs(repoRoot) {
  const skillsRoot = path.join(repoRoot, "skills");
  if (!fs.existsSync(skillsRoot)) return [];
  return fs
    .readdirSync(skillsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(skillsRoot, d.name));
}

function parseFrontmatter(markdown) {
  const lines = markdown.split("\n");
  if (lines[0]?.trim() !== "---") return null;

  let endIndex = -1;
  for (let i = 1; i < Math.min(lines.length, 500); i += 1) {
    if (lines[i].trim() === "---") {
      endIndex = i;
      break;
    }
  }
  if (endIndex === -1) return null;

  const fmLines = lines.slice(1, endIndex);
  const metadata = {};

  // Minimal YAML mapping parser (supports only "key: value" one-liners).
  for (const line of fmLines) {
    if (!line.trim()) continue;
    const m = line.match(/^\s*([A-Za-z0-9_-]+)\s*:\s*(.*)\s*$/);
    if (!m) continue;
    const key = m[1];
    const raw = m[2];
    const value = raw.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1").trim();
    metadata[key] = value;
  }

  return {
    name: typeof metadata.name === "string" && metadata.name ? metadata.name : null,
    description: typeof metadata.description === "string" && metadata.description ? metadata.description : null,
    _raw: metadata,
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function validateSkillName(name) {
  // Mirrors skills-ref validator intent (unicode letters/digits + hyphens, lowercase).
  if (name.length > 64) return `Skill name exceeds 64 chars (${name.length})`;
  if (name !== name.toLowerCase()) return "Skill name must be lowercase";
  if (name.startsWith("-") || name.endsWith("-")) return "Skill name cannot start or end with hyphen";
  if (name.includes("--")) return "Skill name cannot contain consecutive hyphens";
  const ok = /^[\p{Ll}\p{Nd}]+(?:-[\p{Ll}\p{Nd}]+)*$/u.test(name);
  if (!ok) return "Skill name contains invalid characters";
  return null;
}

function runJsonCommand(command, args, cwd) {
  const out = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (out.status !== 0) {
    throw new Error(`Command failed: ${command} ${args.join(" ")}\n${out.stderr || out.stdout}`);
  }
  const text = out.stdout.trim();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Expected JSON output from: ${command} ${args.join(" ")}\nGot:\n${text.slice(0, 1000)}`);
  }
}

// Paths start the line or follow one of these characters. Keep SKILL_REFERENCE in step with skillpack-install.mjs.
const REPO_SKILL_PATH = /(?<![^\s`"'()[\]|,;=*:<>])((?:[^\s`"'()[\]|,;=*:<>]*\/)?)skills\/([A-Za-z0-9][\w-]*)\//g;
const SKILL_REFERENCE = /(?<![^\s`"'()[\]|,;=*:<>])(?:\.\/)?\.\.\/([A-Za-z0-9][\w-]*)\/([^\s`"'()[\]|,;:#?]*)/g;

// The part of a referenced path that can be checked: no trailing punctuation, nothing from a placeholder on.
function checkablePath(rest) {
  const trimmed = rest.replace(/[.*]+$/, "");
  const placeholder = trimmed.search(/[<>{}$*…]|\.\.\./);
  return placeholder === -1 ? trimmed : trimmed.slice(0, trimmed.lastIndexOf("/", placeholder) + 1);
}

function findPathProblems(line, { skillName, skillsRoot, skillNames }) {
  const problems = [];

  for (const [match, prefix, name] of line.matchAll(REPO_SKILL_PATH)) {
    // Install folders (.claude/skills/<name>/) and URLs are fine.
    if (prefix.startsWith("//") || /(^|\/)\.[^./]/.test(prefix)) continue;
    const fix = name === skillName ? "a path relative to this skill's folder" : `'../${name}/'`;
    problems.push(`Path '${match}' only works from this repo's root; use ${fix}`);
  }

  for (const [, name, rest] of line.matchAll(SKILL_REFERENCE)) {
    const target = checkablePath(rest);
    if (!skillNames.has(name)) {
      problems.push(`Reference to a skill that does not exist: ../${name}/${target}`);
    } else if (!fs.existsSync(path.join(skillsRoot, name, target))) {
      problems.push(`Reference to a file that does not exist: ../${name}/${target}`);
    }
  }

  return [...new Set(problems)];
}

function validateSkill(dir, { repoRoot, skillsRoot, skillNames }) {
  const skillPath = path.join(dir, "SKILL.md");
  const relPath = path.relative(repoRoot, skillPath);
  if (!fs.existsSync(skillPath)) return [`${relPath}: Missing SKILL.md`];

  const problems = [];
  const lines = readUtf8(skillPath).split("\n");
  const skillName = path.basename(dir);
  const fm = parseFrontmatter(lines.join("\n"));

  // Report a frontmatter problem on the key's own line, or on line 1 when the key is missing.
  const check = (condition, key, message) => {
    if (condition) return;
    const index = key ? lines.findIndex((l) => l.trim().startsWith(`${key}:`)) : -1;
    problems.push(`${relPath}:${index === -1 ? 1 : index + 1}: ${message}`);
  };

  check(fm, null, "Missing YAML frontmatter");
  if (fm) {
    check(fm.name, "name", "Missing frontmatter 'name'");
    if (fm.name) {
      check(fm.name === skillName, "name", `Frontmatter name mismatch: expected '${skillName}', got '${fm.name}'`);
      const nameError = validateSkillName(fm.name);
      check(!nameError, "name", `Invalid skill name: ${nameError}`);
    }

    check(fm.description, "description", "Missing frontmatter 'description'");
    if (fm.description) {
      check(fm.description.length <= 1024, "description", `Description too long (${fm.description.length} chars)`);
    }

    const compatibility = fm._raw.compatibility;
    check(compatibility, "compatibility", "Missing frontmatter 'compatibility'");
    if (compatibility) {
      check(compatibility.length <= 500, "compatibility", `Compatibility too long (${compatibility.length} chars)`);
      check(
        compatibility.includes("WordPress 7.0") && compatibility.includes("PHP 7.4.0"),
        "compatibility",
        "Compatibility contract mismatch (expected WP 7.0 + PHP 7.4.0+)"
      );
    }
  }

  lines.forEach((line, i) => {
    for (const problem of findPathProblems(line, { skillName, skillsRoot, skillNames })) {
      problems.push(`${relPath}:${i + 1}: ${problem}`);
    }
  });

  return problems;
}

function validateTriageReport(repoRoot) {
  const triageScript = path.join(repoRoot, "skills", "wp-project-triage", "scripts", "detect_wp_project.mjs");
  assert(fs.existsSync(triageScript), "Missing triage detector script");

  const report = runJsonCommand("node", [triageScript], repoRoot);
  assert(report?.tool?.name === "detect_wp_project", "Triage report missing tool.name");
  assert(Array.isArray(report?.project?.kind), "Triage report missing project.kind[]");
  assert(report?.signals?.paths?.repoRoot, "Triage report missing signals.paths.repoRoot");
  assert(report?.tooling?.php && report?.tooling?.node && report?.tooling?.tests, "Triage report missing tooling blocks");
}

function main() {
  const repoRoot = process.cwd();
  const skillsRoot = path.join(repoRoot, "skills");

  const skillDirs = listSkillDirs(repoRoot);
  assert(skillDirs.length > 0, "No skills found under ./skills");

  const skillNames = new Set(skillDirs.map((dir) => path.basename(dir)));
  const problems = skillDirs.flatMap((dir) => validateSkill(dir, { repoRoot, skillsRoot, skillNames }));

  try {
    validateTriageReport(repoRoot);
  } catch (error) {
    problems.push(error.message);
  }

  if (problems.length > 0) {
    process.stderr.write(`${problems.join("\n")}\n\n${problems.length} problem(s) found.\n`);
    process.exitCode = 1;
    return;
  }

  process.stdout.write("OK: skill metadata, skill paths and triage report sanity checks passed.\n");
}

main();
