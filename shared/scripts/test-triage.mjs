// Tests for skills/wp-project-triage/scripts/detect_wp_project.mjs on a full site: each theme in
// wpContent.themes says whether it is a block theme.
// Each case runs the real script on a fake site in a new temporary folder, from a folder outside the site.
// Run with: node --test shared/scripts/test-triage.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(HERE, "../../skills/wp-project-triage/scripts/detect_wp_project.mjs");
const SCHEMA = path.resolve(HERE, "../../skills/wp-project-triage/references/triage.schema.json");
const temps = [];
after(() => {
  for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true });
});

function put(file, contents = "") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

function theme(site, slug, files) {
  const dir = path.join(site, "wp-content", "themes", slug);
  put(path.join(dir, "style.css"), `/*\nTheme Name: ${slug}\n*/\n`);
  for (const name of files) {
    if (name.endsWith("/")) fs.mkdirSync(path.join(dir, name), { recursive: true });
    else put(path.join(dir, name), name === "theme.json" ? '{ "version": 3 }\n' : "");
  }
}

// A fake site with one plugin and one theme per case. HOME is the temporary folder, so no real
// WordPress Studio config is read.
function makeSite() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wp-triage-test-")));
  temps.push(home);
  const site = path.join(home, "sites", "harbor-books");
  put(path.join(site, "wp-load.php"), "<?php\n");
  put(path.join(site, "wp-includes", "version.php"), "<?php\n$wp_version = '7.0';\n");
  put(path.join(site, "wp-content", "plugins", "hello-harbor", "hello-harbor.php"), "<?php\n/*\nPlugin Name: Hello Harbor\n*/\n");
  theme(site, "block-templates", ["theme.json", "templates/index.html"]);
  theme(site, "json-only", ["theme.json"]);
  theme(site, "classic", ["index.php", "functions.php"]);
  theme(site, "block-parts", ["theme.json", "parts/header.html"]);
  theme(site, "json-patterns", ["theme.json", "patterns/footer.php"]);
  theme(site, "templates-no-json", ["templates/index.html"]);
  const cwd = path.join(home, "start");
  fs.mkdirSync(cwd);
  return { home, site, cwd };
}

let box;
let report;
before(() => {
  box = makeSite();
  const result = spawnSync(process.execPath, [SCRIPT, "--root=" + box.site], {
    cwd: box.cwd,
    encoding: "utf8",
    env: { ...process.env, HOME: box.home },
  });
  assert.equal(result.status, 0, result.stderr);
  report = JSON.parse(result.stdout);
});

const themeNamed = (slug) => {
  const found = report.wpContent.themes.find((t) => t.slug === slug);
  assert.ok(found, `${slug} is not in wpContent.themes`);
  return found;
};

test("a theme with theme.json and templates/ is a block theme", () => {
  assert.equal(themeNamed("block-templates").isBlockTheme, true);
  assert.equal(themeNamed("block-templates").hasThemeJson, true);
});

test("a theme with theme.json only is not a block theme", () => {
  assert.equal(themeNamed("json-only").isBlockTheme, false);
  assert.equal(themeNamed("json-only").hasThemeJson, true);
});

test("a classic theme with neither is not a block theme", () => {
  assert.equal(themeNamed("classic").isBlockTheme, false);
  assert.equal(themeNamed("classic").hasThemeJson, false);
});

test("a theme with theme.json and parts/ only is a block theme", () => {
  assert.equal(themeNamed("block-parts").isBlockTheme, true);
});

// A classic theme can register patterns from patterns/ too, so patterns/ alone does not count.
test("a theme with theme.json and patterns/ only is not a block theme", () => {
  assert.equal(themeNamed("json-patterns").isBlockTheme, false);
});

test("a theme with templates/ but no theme.json is not a block theme", () => {
  assert.equal(themeNamed("templates-no-json").isBlockTheme, false);
});

test("the report is still a site report for the folder given with --root", () => {
  assert.equal(report.tool.name, "detect_wp_project");
  assert.equal(report.project.primary, "wp-site");
  assert.ok(report.project.kind.includes("wp-site"));
  assert.equal(fs.realpathSync(report.signals.paths.repoRoot), box.site);
  assert.ok(report.tooling.php && report.tooling.node && report.tooling.tests);
  assert.deepEqual(report.wpContent.plugins.map((p) => p.slug), ["hello-harbor"]);
  assert.equal(report.wpContent.themes.length, 6);
  // The root-level signal keeps its meaning: it looks only at the root folder, so it is false on a site.
  assert.equal(report.signals.isBlockTheme, false);
});

test("every field the schema requires is present", () => {
  const schema = JSON.parse(fs.readFileSync(SCHEMA, "utf8"));
  for (const key of schema.required) assert.ok(key in report, `report is missing ${key}`);
  const wpContent = schema.properties.wpContent;
  for (const key of wpContent.required) assert.ok(key in report.wpContent, `wpContent is missing ${key}`);
  for (const [list, items] of [["plugins", wpContent.properties.plugins.items], ["themes", wpContent.properties.themes.items]]) {
    for (const entry of report.wpContent[list]) {
      for (const key of items.required) assert.ok(key in entry, `${list} entry ${entry.slug} is missing ${key}`);
      for (const [key, { type }] of Object.entries(items.properties)) {
        if (type === "boolean") assert.equal(typeof entry[key], "boolean", `${list} entry ${entry.slug}: ${key}`);
      }
    }
  }
});
