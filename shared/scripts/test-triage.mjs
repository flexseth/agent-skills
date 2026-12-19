// Tests for skills/wp-project-triage/scripts/detect_wp_project.mjs on a full site: each theme in
// wpContent.themes says whether it is a block theme, by the rule of WP_Theme::is_block_theme().
// Also checks that skills/wp-block-themes/scripts/detect_block_themes.mjs uses the same rule.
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
const BLOCK_THEMES_SCRIPT = path.resolve(HERE, "../../skills/wp-block-themes/scripts/detect_block_themes.mjs");
const temps = [];
after(() => {
  for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true });
});

function put(file, contents = "") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

// A theme folder with a style.css header, and a Template header when the theme is a child theme.
function theme(site, slug, files, template = null) {
  const dir = path.join(site, "wp-content", "themes", slug);
  put(path.join(dir, "style.css"), `/*\nTheme Name: ${slug}\n${template ? `Template: ${template}\n` : ""}*/\n`);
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
  // A classic theme that uses add_theme_support( 'block-template-parts' ).
  theme(site, "classic-json-parts", ["index.php", "functions.php", "theme.json", "parts/header.html"]);
  // A classic theme with PHP page templates in templates/.
  theme(site, "classic-json-php-templates", ["index.php", "theme.json", "templates/page-full-width.php"]);
  theme(site, "json-patterns", ["theme.json", "patterns/footer.php"]);
  theme(site, "templates-no-json", ["templates/index.html"]);
  theme(site, "legacy-block-templates", ["block-templates/index.html"]);
  theme(site, "child-of-block", ["theme.json", "functions.php"], "block-templates");
  theme(site, "child-no-json-of-block", ["functions.php"], "block-templates");
  theme(site, "child-of-classic", ["functions.php"], "classic");
  theme(site, "child-missing-parent", ["functions.php"], "not-installed");
  theme(site, "names-itself", ["templates/index.html"], "names-itself");
  // WordPress looks one level up only, so a child of a child theme is not a block theme through its grandparent.
  theme(site, "grandchild-of-block", ["functions.php"], "child-of-block");
  theme(site, "loop-a", ["templates/index.html"], "loop-b");
  theme(site, "loop-b", ["functions.php"], "loop-a");
  const cwd = path.join(home, "start");
  fs.mkdirSync(cwd);
  return { home, site, cwd };
}

let box;
let report;
function triage(root) {
  const result = spawnSync(process.execPath, [SCRIPT, "--root=" + root], {
    cwd: box.cwd,
    encoding: "utf8",
    env: { ...process.env, HOME: box.home },
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
before(() => {
  box = makeSite();
  report = triage(box.site);
});

const themeNamed = (slug) => {
  const found = report.wpContent.themes.find((t) => t.slug === slug);
  assert.ok(found, `${slug} is not in wpContent.themes`);
  return found;
};

test("a theme with theme.json and templates/index.html is a block theme", () => {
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

test("a classic theme with theme.json and parts/ only is not a block theme", () => {
  assert.equal(themeNamed("classic-json-parts").isBlockTheme, false);
  assert.equal(themeNamed("classic-json-parts").hasThemeJson, true);
});

test("a classic theme with theme.json and PHP page templates in templates/ is not a block theme", () => {
  assert.equal(themeNamed("classic-json-php-templates").isBlockTheme, false);
});

// A classic theme can register patterns from patterns/ too, so patterns/ alone does not count.
test("a theme with theme.json and patterns/ only is not a block theme", () => {
  assert.equal(themeNamed("json-patterns").isBlockTheme, false);
});

test("a theme with templates/index.html and no theme.json is a block theme", () => {
  assert.equal(themeNamed("templates-no-json").isBlockTheme, true);
  assert.equal(themeNamed("templates-no-json").hasThemeJson, false);
});

test("a theme with the older block-templates/index.html is a block theme", () => {
  assert.equal(themeNamed("legacy-block-templates").isBlockTheme, true);
});

test("a child theme of a block theme is a block theme", () => {
  assert.equal(themeNamed("child-of-block").isBlockTheme, true);
});

test("a child theme of a classic theme is not a block theme", () => {
  assert.equal(themeNamed("child-of-classic").isBlockTheme, false);
});

test("a child theme whose parent is not installed is not a block theme", () => {
  assert.equal(themeNamed("child-missing-parent").isBlockTheme, false);
});

test("a theme whose Template header names itself is judged by its own folder", () => {
  assert.equal(themeNamed("names-itself").isBlockTheme, true);
});

test("a child of a child theme does not inherit from its grandparent", () => {
  assert.equal(themeNamed("grandchild-of-block").isBlockTheme, false);
});

// WordPress still looks in the folder the Template header names when two themes name each other.
test("two themes that name each other each look in the other's folder once", () => {
  assert.equal(themeNamed("loop-a").isBlockTheme, true);
  assert.equal(themeNamed("loop-b").isBlockTheme, true);
});

test("the report is still a site report for the folder given with --root", () => {
  assert.equal(report.tool.name, "detect_wp_project");
  assert.equal(report.project.primary, "wp-site");
  assert.ok(report.project.kind.includes("wp-site"));
  assert.equal(fs.realpathSync(report.signals.paths.repoRoot), box.site);
  assert.ok(report.tooling.php && report.tooling.node && report.tooling.tests);
  assert.deepEqual(report.wpContent.plugins.map((p) => p.slug), ["hello-harbor"]);
  assert.equal(report.wpContent.themes.length, 16);
  // The root-level signal describes a theme in the root folder only, so it is false on a site.
  assert.equal(report.signals.isBlockTheme, false);
});

// The parent of a child theme is found in the themes folder beside the root.
test("with --root on each theme folder, signals.isBlockTheme and project.primary follow the same rule", () => {
  for (const { slug, isBlockTheme } of report.wpContent.themes) {
    const root = triage(path.join(box.site, "wp-content", "themes", slug));
    assert.equal(root.signals.isBlockTheme, isBlockTheme, `${slug}: signals.isBlockTheme`);
    assert.equal(root.project.primary, isBlockTheme ? "wp-block-theme" : "wp-theme", `${slug}: project.primary`);
  }
});

// detect_block_themes.mjs lists each folder that has a theme.json, and each block theme without one.
function blockThemesReport() {
  const result = spawnSync(process.execPath, [BLOCK_THEMES_SCRIPT, "--root=" + box.site], { cwd: box.cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
const listedSlugs = (listed) => listed.map((t) => path.basename(t.themeRoot));

test("detect_block_themes.mjs marks each theme it lists by the same rule", () => {
  const listed = blockThemesReport().themes;
  const slugs = listed.map((t) => path.basename(t.themeRoot));
  for (const slug of ["block-templates", "child-of-block", "classic-json-parts", "classic-json-php-templates"]) {
    assert.ok(slugs.includes(slug), `${slug} is not listed`);
  }
  for (const { themeRoot, isBlockTheme } of listed) {
    const slug = path.basename(themeRoot);
    assert.equal(isBlockTheme, themeNamed(slug).isBlockTheme, slug);
  }
});

test("detect_block_themes.mjs lists a block theme that has no theme.json", () => {
  const listed = blockThemesReport().themes;
  for (const slug of ["templates-no-json", "legacy-block-templates"]) {
    const found = listed.find((t) => path.basename(t.themeRoot) === slug);
    assert.ok(found, `${slug} is not listed`);
    assert.equal(found.isBlockTheme, true, slug);
    assert.equal(found.hasThemeJson, false, slug);
    assert.equal(found.themeJson, null, slug);
    assert.equal(found.version, null, slug);
  }
});

test("detect_block_themes.mjs lists a child theme without theme.json whose parent has templates/index.html", () => {
  const found = blockThemesReport().themes.find((t) => path.basename(t.themeRoot) === "child-no-json-of-block");
  assert.ok(found, "child-no-json-of-block is not listed");
  assert.equal(found.isBlockTheme, true);
  assert.equal(found.hasThemeJson, false);
  assert.equal(found.themeJson, null);
});

test("detect_block_themes.mjs does not list a classic theme that has no theme.json", () => {
  const slugs = listedSlugs(blockThemesReport().themes);
  for (const slug of ["classic", "child-of-classic", "child-missing-parent", "grandchild-of-block"]) {
    assert.ok(!slugs.includes(slug), `${slug} is listed`);
  }
});

test("detect_block_themes.mjs lists a theme with theme.json once, with its theme.json path", () => {
  const { themes, count } = blockThemesReport();
  assert.equal(count, themes.length);
  const slugs = listedSlugs(themes);
  assert.equal(new Set(slugs).size, slugs.length, "a theme is listed twice");
  const found = themes.filter((t) => path.basename(t.themeRoot) === "block-templates");
  assert.equal(found.length, 1);
  assert.equal(found[0].themeJson, path.join("wp-content", "themes", "block-templates", "theme.json"));
  assert.equal(found[0].hasThemeJson, true);
  assert.equal(found[0].version, 3);
  assert.equal(found[0].isBlockTheme, true);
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
