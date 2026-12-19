import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const TOOL_VERSION = "0.1.0";

const DEFAULT_IGNORES = new Set([
  ".git",
  "node_modules",
  "vendor",
  "dist",
  "build",
  "coverage",
  ".next",
  ".turbo",
]);

// Installed plugins and themes often ship only their built blocks.
const BLOCK_IGNORES = new Set([...DEFAULT_IGNORES].filter((name) => name !== "build" && name !== "dist"));

// Scenarios under eval/ mention WP-CLI commands that the project itself does not use.
const WP_CLI_IGNORES = new Set([...DEFAULT_IGNORES, "eval"]);

// Copies of this skills library found inside the project. No scan goes into them.
const libraryCopies = new Set();

function statSafe(p) {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

function readFileSafe(p, maxBytes = 256 * 1024) {
  try {
    const buf = fs.readFileSync(p);
    if (buf.byteLength > maxBytes) return buf.subarray(0, maxBytes).toString("utf8");
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

function scanForTokens(repoRoot, { tokens, exts, maxFiles = 2500, maxDepth = 8, ignores }) {
  const loweredTokens = tokens.map((t) => t.toLowerCase());
  const matches = new Map();

  const { results: files, truncated } = findFilesRecursive(
    repoRoot,
    (p) => {
      const ext = path.extname(p).toLowerCase();
      return exts.includes(ext);
    },
    { maxFiles, maxDepth, ignores }
  );

  for (const filePath of files) {
    const contents = readFileSafe(filePath, 128 * 1024);
    if (!contents) continue;
    const haystack = contents.toLowerCase();

    for (let i = 0; i < loweredTokens.length; i += 1) {
      const token = loweredTokens[i];
      if (matches.has(token)) continue;
      if (haystack.includes(token)) matches.set(token, path.relative(repoRoot, filePath));
    }
    if (matches.size === loweredTokens.length) break;
  }

  return {
    truncated,
    matches: Object.fromEntries([...matches.entries()]),
  };
}

function existsFile(p) {
  const st = statSafe(p);
  return Boolean(st && st.isFile());
}

function existsDir(p) {
  const st = statSafe(p);
  return Boolean(st && st.isDirectory());
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
}

function isAgentSkillsLibrary(dir) {
  return (
    listDir(path.join(dir, "shared", "scripts")).some((name) => /^skillpack-.*\.mjs$/.test(name)) &&
    listDir(path.join(dir, "skills")).some((name) => existsFile(path.join(dir, "skills", name, "SKILL.md")))
  );
}

function detectPackageManager(repoRoot) {
  const hasPnpm = existsFile(path.join(repoRoot, "pnpm-lock.yaml"));
  const hasYarn = existsFile(path.join(repoRoot, "yarn.lock"));
  const hasNpm = existsFile(path.join(repoRoot, "package-lock.json"));
  const hasBun = existsFile(path.join(repoRoot, "bun.lockb")) || existsFile(path.join(repoRoot, "bun.lock"));
  if (hasPnpm) return "pnpm";
  if (hasYarn) return "yarn";
  if (hasBun) return "bun";
  if (hasNpm) return "npm";
  return null;
}

function findFilesRecursive(repoRoot, predicate, { maxFiles = 6000, maxDepth = 8, ignores = DEFAULT_IGNORES } = {}) {
  const results = [];
  const queue = [{ dir: repoRoot, depth: 0 }];
  let visited = 0;

  while (queue.length > 0) {
    const { dir, depth } = queue.shift();
    if (depth > maxDepth) continue;

    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    if (depth > 0 && entries.some((ent) => ent.name === "shared") && isAgentSkillsLibrary(dir)) {
      libraryCopies.add(dir);
      continue;
    }

    for (const ent of entries) {
      const fullPath = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ignores.has(ent.name)) continue;
        queue.push({ dir: fullPath, depth: depth + 1 });
        continue;
      }
      if (!ent.isFile()) continue;

      visited += 1;
      if (visited > maxFiles) return { results, truncated: true };
      if (predicate(fullPath)) results.push(fullPath);
    }
  }

  return { results, truncated: false };
}

function detectPluginHeaderFromPhpFile(filePath) {
  const contents = readFileSafe(filePath, 128 * 1024);
  if (!contents) return null;
  const headerMatch = contents.match(/^\s*\*?\s*Plugin Name:\s*(.+)\s*$/im);
  if (!headerMatch) return null;
  return headerMatch[1].trim();
}

function detectThemeHeaderFromStyleCss(filePath) {
  const contents = readFileSafe(filePath, 128 * 1024);
  if (!contents) return null;
  const headerMatch = contents.match(/^\s*\*?\s*Theme Name:\s*(.+)\s*$/im);
  if (!headerMatch) return null;
  return headerMatch[1].trim();
}

// Reads a plugin or theme header as WordPress does: from the first 8 KB, in any comment style.
function readHeader(filePath, header) {
  let contents;
  try {
    const fd = fs.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(8 * 1024);
      contents = buf.toString("utf8", 0, fs.readSync(fd, buf, 0, buf.length, 0));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
  const match = contents
    .replace(/\r/g, "\n")
    .match(new RegExp(`^(?:[ \\t]*<\\?php)?[ \\t/*#@]*${header}:(.*)$`, "im"));
  return match?.[1].replace(/\s*(?:\*\/|\?>).*/, "").trim() || null;
}

function isReadableFile(p) {
  try {
    fs.accessSync(p, fs.constants.R_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

// True when WordPress would call the theme in this folder a block theme, as WP_Theme::is_block_theme() does: it has
// templates/index.html, or the older block-templates/index.html. Each file is looked for as WP_Theme::get_file_path()
// does: in the theme's own folder, and when it is not there, in the parent theme folder beside it that the Template
// header of its style.css names. theme.json, parts/ and other files in templates/ play no part. WordPress looks only
// one level up, so a theme that names itself, or a loop of Template headers, ends here.
function isBlockThemeFolder(dir) {
  const template = readHeader(path.join(dir, "style.css"), "Template");
  const parent =
    template && template !== "." && template !== ".." && !/[\\/]/.test(template) ? path.join(path.dirname(dir), template) : dir;
  return ["templates/index.html", "block-templates/index.html"].some((file) => {
    const own = path.join(dir, file);
    return isReadableFile(parent === dir || fs.existsSync(own) ? own : path.join(parent, file));
  });
}

// Counts blocks by name, so a block found in both src/ and build/ counts once.
function countBlocks(dir) {
  const { results, truncated } = findFilesRecursive(dir, (p) => path.basename(p) === "block.json", {
    maxFiles: 20000,
    maxDepth: 10,
    ignores: BLOCK_IGNORES,
  });
  const names = new Set();
  for (const file of results) {
    try {
      const { name } = JSON.parse(readFileSafe(file));
      if (typeof name === "string") names.add(name);
    } catch {
      // ignore
    }
  }
  return { blockCount: names.size, truncated };
}

// Lists the plugins and themes in wp-content. Each one is scanned on its own, so a large one cannot hide the rest.
function listWpContent(pluginsDir, themesDir) {
  const plugins = [];
  const themes = [];
  const truncated = [];

  const describe = (dir, slug, name, extra = {}) => {
    const blocks = countBlocks(dir);
    if (blocks.truncated) truncated.push(slug);
    return {
      slug,
      name,
      blockCount: blocks.blockCount,
      ...extra,
      hasPackageJson: existsFile(path.join(dir, "package.json")),
      hasBuildScript: typeof parsePackageJson(dir)?.scripts?.build === "string",
    };
  };

  for (const entry of listDir(pluginsDir)) {
    const full = path.join(pluginsDir, entry);
    if (existsDir(full)) {
      if (isAgentSkillsLibrary(full)) continue;
      const phpFiles = listDir(full).filter((name) => name.toLowerCase().endsWith(".php"));
      // The main file is usually <slug>.php.
      phpFiles.sort((a, b) => Number(b === `${entry}.php`) - Number(a === `${entry}.php`));
      for (const phpFile of phpFiles) {
        const name = readHeader(path.join(full, phpFile), "Plugin Name");
        if (!name) continue;
        plugins.push(describe(full, entry, name));
        break;
      }
    } else if (entry.toLowerCase().endsWith(".php")) {
      const name = readHeader(full, "Plugin Name");
      if (!name) continue;
      plugins.push({ slug: entry.slice(0, -4), name, blockCount: 0, hasPackageJson: false, hasBuildScript: false });
    }
  }

  for (const entry of listDir(themesDir)) {
    const full = path.join(themesDir, entry);
    const name = readHeader(path.join(full, "style.css"), "Theme Name");
    if (!name || isAgentSkillsLibrary(full)) continue;
    const hasThemeJson = existsFile(path.join(full, "theme.json"));
    themes.push(describe(full, entry, name, { hasThemeJson, isBlockTheme: isBlockThemeFolder(full) }));
  }

  return { plugins, themes, truncated };
}

// Asks WP-CLI which theme is active. A failure gives a note, never an error.
function askActiveTheme(repoRoot, themesDir, isStudioSite) {
  const unknown = (reason) => ({ activeTheme: null, note: `Active theme unknown: ${reason}.` });
  if (!existsFile(path.join(repoRoot, "wp-includes", "version.php"))) {
    return unknown("the WordPress core files are not in this folder, so WP-CLI was not run");
  }
  // Without --url, WP-CLI answers for the network's main site, and each site can have its own theme.
  if (isMultisite(repoRoot)) {
    return unknown("this is a multisite network, where each site can have its own theme, so WP-CLI was not run. Ask which site the work is for");
  }

  const command = isStudioSite ? "studio wp" : "wp";
  const args = ["option", "get", "stylesheet", "--skip-plugins", "--skip-themes"];
  const options = { encoding: "utf8", timeout: 10000, killSignal: "SIGKILL", stdio: ["ignore", "pipe", "ignore"] };
  // WP-CLI uses the nearest wp-cli.yml in the folder it runs in or above it, and a global config, and their require
  // setting runs PHP. A wp-cli.yml in the site could send the command to a remote server, and one in a shared folder
  // such as /tmp could run another user's PHP. So wp runs from a new private folder holding an empty wp-cli.yml, which
  // ends the search there, and WP_CLI_CONFIG_PATH points the global config at the same empty file.
  let result;
  if (isStudioSite) {
    result = spawnSync("studio", ["wp", ...args], { ...options, cwd: repoRoot });
  } else {
    let privateDir = null;
    try {
      privateDir = fs.mkdtempSync(path.join(os.tmpdir(), "wp-triage-"));
      const emptyConfig = path.join(privateDir, "wp-cli.yml");
      fs.writeFileSync(emptyConfig, "");
      result = spawnSync("wp", [...args, `--path=${repoRoot}`], {
        ...options,
        cwd: privateDir,
        env: { ...process.env, WP_CLI_CONFIG_PATH: emptyConfig },
      });
    } catch {
      return unknown("triage could not make a private folder to run wp from");
    } finally {
      if (privateDir) fs.rmSync(privateDir, { recursive: true, force: true });
    }
  }

  if (result.error?.code === "ENOENT") return unknown(`${command} is not installed`);
  if (result.error?.code === "ETIMEDOUT") return unknown(`${command} took too long`);
  if (result.error || result.status !== 0) return unknown(`${command} could not read the site`);

  // PHP can print warnings around the answer.
  const slug = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => /^[\w.-]+(\/[\w.-]+)?$/.test(line) && existsDir(path.join(themesDir, line)));
  return slug ? { activeTheme: slug, note: null } : unknown(`${command} did not name a theme in wp-content/themes`);
}

function isInsideFolder(child, parent) {
  const rel = path.relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

// True when Studio knows this folder as one of its sites. Studio's config also holds each site's admin password,
// so read only the paths.
function isListedStudioSite(repoRoot) {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".studio", "config.json"), "utf8"));
    const target = fs.realpathSync(repoRoot);
    return (Array.isArray(config?.sites) ? config.sites : []).some((site) => {
      try {
        return typeof site?.path === "string" && fs.realpathSync(site.path) === target;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

// Combines two wp-env configs the way wp-env does: mappings merge key by key, each environment merges
// recursively, and any other setting, such as the plugins or themes list, is replaced.
function mergeWpEnvConfig(base, next) {
  const merged = { ...base };
  for (const [key, value] of Object.entries(next ?? {})) {
    if (key === "mappings") merged.mappings = { ...(base.mappings ?? {}), ...(value ?? {}) };
    else if (key === "env") {
      merged.env = { ...(base.env ?? {}) };
      for (const [name, envConfig] of Object.entries(value ?? {})) {
        merged.env[name] = mergeWpEnvConfig(merged.env[name] ?? {}, envConfig);
      }
    } else merged[key] = value;
  }
  return merged;
}

// The plugin and theme folders that a wp-env project maps into WordPress, from .wp-env.json merged with
// .wp-env.override.json, for both the development and tests environments, or null when it maps none.
// Sources that aren't local folders, such as GitHub repos and zip URLs, are skipped, and so is the
// project root, which triage already describes.
function readWpEnvFolders(repoRoot) {
  let config = null;
  for (const name of [".wp-env.json", ".wp-env.override.json"]) {
    const text = readFileSafe(path.join(repoRoot, name));
    if (text === null) continue;
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object") config = mergeWpEnvConfig(config ?? {}, parsed);
    } catch {
      // A file wp-env can't read either.
    }
  }
  if (!config) return null;

  const found = { plugins: new Set(), themes: new Set() };
  const localDir = (source) => {
    if (typeof source !== "string" || !/^(?:\.|~[\\/]|\/|[A-Za-z]:[\\/])/.test(source)) return null;
    const full = path.resolve(repoRoot, source.replace(/^~(?=[\\/])/, () => os.homedir()));
    return existsDir(full) ? full : null;
  };
  const childDirs = (dir) =>
    listDir(dir)
      .filter((name) => !name.startsWith(".") && name !== "node_modules" && existsDir(path.join(dir, name)))
      .map((name) => path.join(dir, name));
  const TYPES = { plugins: "plugins", "mu-plugins": "plugins", themes: "themes" };

  const { env, ...shared } = config;
  for (const name of ["development", "tests"]) {
    const effective = mergeWpEnvConfig(shared, env?.[name] ?? {});
    // Each slot, such as plugins/my-plugin, holds the folder WordPress loads there. A mapping of a whole
    // folder fills slots first, and a mapping or list entry for one plugin or theme replaces its slot.
    const slots = new Map();
    const fill = (folder, dir) => {
      for (const child of childDirs(dir)) slots.set(`${folder}/${path.basename(child)}`, child);
    };
    const mappings = Object.entries(effective.mappings ?? {}).map(([target, source]) => [
      target.replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""),
      localDir(source),
    ]);
    for (const [target, dir] of mappings) {
      if (!dir) continue;
      if (target === "wp-content") {
        for (const folder of Object.keys(TYPES)) fill(folder, path.join(dir, folder));
      } else {
        const folder = target.match(/^wp-content\/(plugins|mu-plugins|themes)$/)?.[1];
        if (folder) fill(folder, dir);
      }
    }
    for (const [type, folder] of [["plugins", "plugins"], ["themes", "themes"]]) {
      for (const source of Array.isArray(effective[type]) ? effective[type] : []) {
        const dir = localDir(source);
        if (dir) slots.set(`${folder}/${path.basename(dir)}`, dir);
      }
    }
    for (const [target, dir] of mappings) {
      const slot = target.match(/^wp-content\/((?:plugins|mu-plugins|themes)\/[^/]+)$/)?.[1];
      if (slot && dir) slots.set(slot, dir);
    }
    for (const [slot, dir] of slots) {
      if (dir !== repoRoot) found[TYPES[slot.split("/")[0]]].add(dir);
    }
  }
  if (found.plugins.size === 0 && found.themes.size === 0) return null;

  const shown = (dir) => (isInsideFolder(dir, repoRoot) ? path.relative(repoRoot, dir) : dir);
  const describe = (dir, name) => ({ path: shown(dir), name: name || path.basename(dir), blockCount: countBlocks(dir).blockCount });
  const pluginName = (dir) =>
    listDir(dir)
      .filter((file) => file.toLowerCase().endsWith(".php"))
      .map((file) => readHeader(path.join(dir, file), "Plugin Name"))
      .find(Boolean);
  const byPath = (a, b) => a.path.localeCompare(b.path, "en");
  return {
    plugins: [...found.plugins].map((dir) => describe(dir, pluginName(dir))).sort(byPath),
    themes: [...found.themes].map((dir) => describe(dir, readHeader(path.join(dir, "style.css"), "Theme Name"))).sort(byPath),
  };
}

function isCoreDevCheckout(dir) {
  return (
    existsDir(path.join(dir, "src", "wp-includes")) &&
    (existsDir(path.join(dir, "tests", "phpunit")) || existsFile(path.join(dir, "wp-tests-config-sample.php")))
  );
}

// The wp-config.php WordPress reads. WordPress also reads one a level up.
function findWpConfig(repoRoot) {
  const parent = path.dirname(repoRoot);
  const config = path.join(repoRoot, "wp-config.php");
  if (!existsFile(config) && !existsFile(path.join(parent, "wp-settings.php"))) return path.join(parent, "wp-config.php");
  return config;
}

// PHP source without its comments. Quoted strings are kept, so a // or /* inside one, as in a salt, is not a comment.
function stripPhpComments(source) {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < source.length && source[j] !== ch) j += source[j] === "\\" ? 2 : 1;
      out += source.slice(i, j + 1);
      i = j + 1;
    } else if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2);
      out += " ";
      i = end === -1 ? source.length : end + 2;
    } else if (ch === "#" || source.startsWith("//", i)) {
      const end = source.indexOf("\n", i);
      i = end === -1 ? source.length : end;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

// True when wp-config.php may turn on multisite. Any value but a literal false counts, so a value
// worked out when WordPress runs leaves the active theme unknown instead of guessing.
function isMultisite(repoRoot) {
  const code = stripPhpComments(readFileSafe(findWpConfig(repoRoot)) ?? "");
  return [...code.matchAll(/\bdefine\s*\(\s*['"]MULTISITE['"]\s*,([^;]*)\)\s*;/gi)].some(
    ([, value]) => !/^\s*(?:false|0|''|"")\s*$/i.test(value)
  );
}

// True when wp-config.php moves the content folder.
function setsCustomContentDir(repoRoot) {
  const config = findWpConfig(repoRoot);
  const value = (readFileSafe(config) ?? "").match(/^[ \t]*define\(\s*['"]WP_CONTENT_DIR['"]\s*,(.*)$/m)?.[1];
  if (value === undefined) return false;
  const isDefault = /^\s*(?:ABSPATH|__DIR__|dirname\(\s*__FILE__\s*\))\s*\.\s*['"]\/?wp-content\/?['"]\s*\)/.test(value);
  return !(isDefault && path.dirname(config) === repoRoot);
}

// A core development checkout keeps its version.php under src/.
// True when wp-config.php moves the plugins folder somewhere other than wp-content/plugins.
function setsCustomPluginDir(repoRoot) {
  const value = (readFileSafe(findWpConfig(repoRoot)) ?? "").match(/^[ \t]*define\(\s*['"]WP_PLUGIN_DIR['"]\s*,(.*)$/m)?.[1];
  if (value === undefined) return false;
  return !/^\s*WP_CONTENT_DIR\s*\.\s*['"]\/plugins\/?['"]\s*\)/.test(value);
}

function guessWpCoreVersionFromCheckout(repoRoot) {
  const source = ["wp-includes/version.php", "src/wp-includes/version.php"].find((p) => existsFile(path.join(repoRoot, p)));
  if (!source) return { value: null, source: null };
  const contents = readFileSafe(path.join(repoRoot, source), 64 * 1024);
  if (!contents) return { value: null, source: null };
  const match = contents.match(/\$wp_version\s*=\s*'([^']+)'/);
  return { value: match ? match[1] : null, source };
}

function guessGutenbergVersion(repoRoot) {
  const gutenbergPackageJson = path.join(repoRoot, "packages", "plugins", "package.json");
  const rootPackageJson = path.join(repoRoot, "package.json");

  for (const candidate of [gutenbergPackageJson, rootPackageJson]) {
    if (!existsFile(candidate)) continue;
    const txt = readFileSafe(candidate);
    if (!txt) continue;
    try {
      const pkg = JSON.parse(txt);
      if (pkg?.name === "@wordpress/plugins" && typeof pkg?.version === "string") {
        return { value: pkg.version, source: path.relative(repoRoot, candidate) };
      }
      if (pkg?.name === "gutenberg" && typeof pkg?.version === "string") {
        return { value: pkg.version, source: path.relative(repoRoot, candidate) };
      }
    } catch {
      // ignore
    }
  }
  return { value: null, source: null };
}

function parsePackageJson(repoRoot) {
  const p = path.join(repoRoot, "package.json");
  if (!existsFile(p)) return null;
  const txt = readFileSafe(p);
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {
    return null;
  }
}

function parseComposerJson(repoRoot) {
  const p = path.join(repoRoot, "composer.json");
  if (!existsFile(p)) return null;
  const txt = readFileSafe(p);
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {
    return null;
  }
}

function detectConfigConstants(repoRoot) {
  const { results: configFiles } = findFilesRecursive(repoRoot, (p) => path.basename(p) === "wp-config.php", {
    maxFiles: 4000,
    maxDepth: 4,
  });
  const configPath = configFiles[0] ?? null;
  if (!configPath) {
    return { source: null, constants: {} };
  }

  const contents = readFileSafe(configPath, 256 * 1024);
  if (!contents) return { source: path.relative(repoRoot, configPath), constants: {} };

  const c = contents;
  const enabled = (name) =>
    new RegExp(`define\\(\\s*['"]${name}['"]\\s*,\\s*(true|1)\\s*\\)`, "i").test(c) ||
    new RegExp(`\\b${name}\\b\\s*=\\s*(true|1)`, "i").test(c);

  const mentioned = (name) => new RegExp(`\\b${name}\\b`, "i").test(c);

  return {
    source: path.relative(repoRoot, configPath),
    constants: {
      savequeriesMentioned: mentioned("SAVEQUERIES"),
      savequeriesEnabled: enabled("SAVEQUERIES"),
      wpDebugMentioned: mentioned("WP_DEBUG"),
      wpDebugEnabled: enabled("WP_DEBUG"),
      disableWpCronMentioned: mentioned("DISABLE_WP_CRON"),
      disableWpCronEnabled: enabled("DISABLE_WP_CRON"),
    },
  };
}

function detectKinds(repoRoot, signals, wpEnv) {
  if (signals.isAgentSkillsLibrary) return { kind: ["unknown"], primary: "unknown" };

  const kinds = new Set();

  if (signals.isGutenbergRepo) kinds.add("gutenberg");
  if (signals.isWpCoreCheckout) kinds.add("wp-core");
  if (signals.hasWpContentDir) kinds.add("wp-site");
  if (signals.detectedThemeName) kinds.add(signals.isBlockTheme ? "wp-block-theme" : "wp-theme");
  if (signals.detectedPluginName) kinds.add(signals.isBlockPlugin ? "wp-block-plugin" : "wp-plugin");
  if (signals.hasMuPluginsDir) kinds.add("wp-mu-plugin");

  // A wp-env project with no plugin or theme of its own at the root.
  if (kinds.size === 0 && wpEnv) kinds.add("wp-env");
  if (kinds.size === 0) kinds.add("unknown");

  const priority = [
    "gutenberg",
    "wp-core",
    "wp-site",
    "wp-block-theme",
    "wp-block-plugin",
    "wp-theme",
    "wp-mu-plugin",
    "wp-plugin",
    "wp-env",
    "unknown",
  ];
  let primary = "unknown";
  for (const k of priority) {
    if (kinds.has(k)) {
      primary = k;
      break;
    }
  }

  return { kind: [...kinds], primary };
}

function buildRecommendations({ repoRoot, primaryKind, packageManager, packageJson, composerJson, tooling, signals, hasMovedWpContent, wpContent, wpContentNotes }) {
  const commands = [];
  const notes = [];

  if (tooling.node.hasPackageJson) {
    const pm = packageManager ?? "npm";
    const run = pm === "yarn" ? "yarn" : `${pm} run`;
    const hasScript = (name) => Boolean(packageJson?.scripts && Object.prototype.hasOwnProperty.call(packageJson.scripts, name));
    if (hasScript("lint")) commands.push(`${run} lint`);
    if (hasScript("test")) commands.push(`${run} test`);
    if (hasScript("build")) commands.push(`${run} build`);
    if (hasScript("start")) commands.push(`${run} start`);
    if (tooling.node.usesWordpressScripts) notes.push("Detected @wordpress/scripts usage; prefer its standard lint/build/test scripts.");
  }

  if (tooling.php.hasComposerJson) {
    commands.push("composer install");
    if (tooling.php.phpunitXml.length > 0) commands.push("vendor/bin/phpunit");
  }

  if (tooling.tests.hasWpEnv) notes.push("Detected wp-env; E2E workflows may rely on Docker.");
  if (signals.scanTruncated) notes.push("Scan truncated due to file limit; some signals may be missing.");
  if (signals.isAgentSkillsLibrary) {
    notes.push("This is the agent-skills library, not a WordPress project. Pass --root=<path to the site>.");
  } else if (hasMovedWpContent) {
    notes.push(
      "WordPress core files without a wp-content folder, and not a core development checkout. The site probably keeps its content folder elsewhere (look for WP_CONTENT_DIR in wp-config.php). Find that folder before choosing where work goes."
    );
  } else if (primaryKind === "unknown") notes.push("Could not confidently classify repo; inspect root for plugin/theme headers or wp-content structure.");

  if (signals.isStudioSite) notes.push("WordPress Studio site: run every WP-CLI command as `studio wp`.");
  notes.push(...wpContentNotes);
  for (const copy of [...libraryCopies].sort()) {
    notes.push(
      `Found the agent-skills library at \`${path.relative(repoRoot, copy)}\`; install it with \`skillpack-install\` instead of keeping it in the project.`
    );
  }

  let blocks = null;
  if (primaryKind === "wp-site") {
    const owners = (type, items) =>
      items.filter((item) => item.blockCount > 0).map(({ slug, blockCount }) => ({ type, slug, blockCount }));
    blocks = {
      owners: [...owners("plugin", wpContent.plugins), ...owners("theme", wpContent.themes)],
      defaultTarget: "wp-content/plugins/<new-plugin>",
    };
  }

  return { commands, notes, blocks };
}

// The folder to inspect: --root=<path>, or the current folder.
function getRepoRoot(argv) {
  const arg = argv.find((a) => a === "--root" || a.startsWith("--root="));
  if (arg === undefined) return process.cwd();

  const value = arg.slice("--root=".length).trim();
  // Shells often leave the ~ in --root=~/folder as it is.
  const root = path.resolve(value.replace(/^~(?=$|[\\/])/, () => os.homedir()));
  if (!value || !existsDir(root)) {
    process.stderr.write(`--root needs an existing folder, written as --root=<path>. Got: ${arg}\n`);
    process.exit(1);
  }
  return root;
}

function main() {
  const repoRoot = getRepoRoot(process.argv.slice(2));

  const wpContent = path.join(repoRoot, "wp-content");
  const pluginsDir = path.join(wpContent, "plugins");
  const muPluginsDir = path.join(wpContent, "mu-plugins");
  const themesDir = path.join(wpContent, "themes");

  const isLibrary = isAgentSkillsLibrary(repoRoot);
  // The root scans can stop early, so look in the likely places for a copy of this library first.
  for (const dir of [repoRoot, wpContent, pluginsDir, muPluginsDir, themesDir]) {
    for (const name of listDir(dir)) {
      if (isAgentSkillsLibrary(path.join(dir, name))) libraryCopies.add(path.join(dir, name));
    }
  }

  // A development checkout can also be inspected from its src/ folder. Core files alone are a site, not a checkout.
  const isWpCoreCheckout =
    isCoreDevCheckout(repoRoot) ||
    (path.basename(repoRoot) === "src" && isCoreDevCheckout(path.dirname(repoRoot)));
  const hasMovedWpContent =
    !isWpCoreCheckout && existsFile(path.join(repoRoot, "wp-includes", "version.php")) && !existsDir(wpContent);
  // A site can keep its own packages/ folder, so a root with wp-content must also be named gutenberg.
  const isGutenbergRepo =
    (!existsDir(wpContent) || parsePackageJson(repoRoot)?.name === "gutenberg") &&
    existsDir(path.join(repoRoot, "packages")) &&
    (existsDir(path.join(repoRoot, "packages", "block-editor")) || existsDir(path.join(repoRoot, "packages", "components")));

  const packageJson = parsePackageJson(repoRoot);
  const composerJson = parseComposerJson(repoRoot);
  const packageManager = detectPackageManager(repoRoot);

  const usesWordpressScripts = Boolean(
    packageJson?.devDependencies?.["@wordpress/scripts"] ||
      packageJson?.dependencies?.["@wordpress/scripts"] ||
      packageJson?.scripts?.build?.includes("wp-scripts") ||
      packageJson?.scripts?.start?.includes("wp-scripts") ||
      packageJson?.scripts?.test?.includes("wp-scripts") ||
      packageJson?.scripts?.lint?.includes("wp-scripts")
  );

  const pkgHasInteractivity = Boolean(
    packageJson?.devDependencies?.["@wordpress/interactivity"] || packageJson?.dependencies?.["@wordpress/interactivity"]
  );
  const pkgHasAbilities = Boolean(
    packageJson?.devDependencies?.["@wordpress/abilities"] || packageJson?.dependencies?.["@wordpress/abilities"]
  );

  const hasWpContentDir = existsDir(wpContent);
  const hasPluginsDir = existsDir(pluginsDir);
  const hasThemesDir = existsDir(themesDir);
  const hasMuPluginsDir = existsDir(muPluginsDir);

  const config = detectConfigConstants(repoRoot);

  const pluginCandidates = [];
  const themeCandidates = [];

  // Root-level plugin/theme detection (common when repo root is the plugin/theme).
  for (const entry of fs.readdirSync(repoRoot, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (entry.name.toLowerCase().endsWith(".php")) pluginCandidates.push(path.join(repoRoot, entry.name));
    if (entry.name === "style.css") themeCandidates.push(path.join(repoRoot, entry.name));
  }

  let detectedPluginName = null;
  for (const phpFile of pluginCandidates) {
    detectedPluginName = detectPluginHeaderFromPhpFile(phpFile);
    if (detectedPluginName) break;
  }

  let detectedThemeName = null;
  for (const styleCss of themeCandidates) {
    detectedThemeName = detectThemeHeaderFromStyleCss(styleCss);
    if (detectedThemeName) break;
  }

  const { results: blockJsonFiles, truncated: scanTruncated } = findFilesRecursive(
    repoRoot,
    (p) => path.basename(p) === "block.json",
    { maxFiles: 6000, maxDepth: 8 }
  );
  const { results: themeJsonFiles } = findFilesRecursive(repoRoot, (p) => path.basename(p) === "theme.json", {
    maxFiles: 6000,
    maxDepth: 8,
  });

  const templatesDirCandidates = [
    path.join(repoRoot, "templates"),
    path.join(repoRoot, "parts"),
    path.join(repoRoot, "patterns"),
  ];

  const isBlockTheme = themeJsonFiles.length > 0 && templatesDirCandidates.some((p) => existsDir(p));
  const isBlockPlugin = blockJsonFiles.length > 0;

  const interactivityScan = scanForTokens(repoRoot, {
    tokens: ["data-wp-interactive", "@wordpress/interactivity", "viewScriptModule"],
    exts: [".php", ".js", ".ts", ".tsx", ".json", ".html"],
    maxFiles: 2500,
    maxDepth: 8,
  });

  const abilitiesScan = scanForTokens(repoRoot, {
    tokens: [
      "wp_register_ability(",
      "wp_register_ability_category(",
      "wp_abilities_api_init",
      "wp_abilities_api_categories_init",
      "wp-abilities/v1",
      "@wordpress/abilities",
    ],
    exts: [".php", ".js", ".ts", ".tsx"],
    maxFiles: 2500,
    maxDepth: 8,
  });

  const innerBlocksScan = scanForTokens(repoRoot, {
    tokens: ["InnerBlocks", "useInnerBlocksProps", "InnerBlocks.Content"],
    exts: [".js", ".ts", ".tsx"],
    maxFiles: 2500,
    maxDepth: 8,
  });

  const wpCliConfigBasenames = new Set([
    "wp-cli.yml",
    "wp-cli.yaml",
    "wp-cli.local.yml",
    "wp-cli.local.yaml",
    ".wp-cli.yml",
    ".wp-cli.yaml",
  ]);
  const { results: wpCliConfigFiles, truncated: wpCliConfigTruncated } = findFilesRecursive(
    repoRoot,
    (p) => wpCliConfigBasenames.has(path.basename(p)),
    { maxFiles: 6000, maxDepth: 6, ignores: WP_CLI_IGNORES }
  );

  const composerRequire = composerJson?.require && typeof composerJson.require === "object" ? composerJson.require : {};
  const composerRequireDev =
    composerJson?.["require-dev"] && typeof composerJson["require-dev"] === "object" ? composerJson["require-dev"] : {};
  const composerHasWpCli = Boolean(
    composerRequire["wp-cli/wp-cli"] ||
      composerRequireDev["wp-cli/wp-cli"] ||
      composerRequire["wp-cli/wp-cli-bundle"] ||
      composerRequireDev["wp-cli/wp-cli-bundle"]
  );

  const wpCliTokenScan = scanForTokens(repoRoot, {
    tokens: [
      "wp search-replace",
      "wp db export",
      "wp db import",
      "wp cron event",
      "wp cache flush",
      "wp rewrite flush",
      "wp plugin update",
      "wp theme update",
    ],
    exts: [".sh", ".yml", ".yaml", ".js", ".ts", ".php", ".json"],
    maxFiles: 2500,
    maxDepth: 8,
    ignores: WP_CLI_IGNORES,
  });

  const usesInteractivityApi = pkgHasInteractivity || Object.keys(interactivityScan.matches).length > 0;
  const usesAbilitiesApi = pkgHasAbilities || Object.keys(abilitiesScan.matches).length > 0;
  const usesInnerBlocks = Object.keys(innerBlocksScan.matches).length > 0;
  const usesWpCli = composerHasWpCli || wpCliConfigFiles.length > 0 || Object.keys(wpCliTokenScan.matches).length > 0;

  const wpContentRoot = path.join(repoRoot, "wp-content");
  const hasObjectCacheDropin = existsFile(path.join(wpContentRoot, "object-cache.php"));
  const hasAdvancedCacheDropin = existsFile(path.join(wpContentRoot, "advanced-cache.php"));
  const hasDbDropin = existsFile(path.join(wpContentRoot, "db.php"));
  const hasSunriseDropin = existsFile(path.join(wpContentRoot, "sunrise.php"));
  const hasQueryMonitorPlugin = existsDir(path.join(wpContentRoot, "plugins", "query-monitor"));
  const hasPerformanceLabPlugin = existsDir(path.join(wpContentRoot, "plugins", "performance-lab"));

  const isSite = hasWpContentDir && !isWpCoreCheckout && !isGutenbergRepo && !isLibrary;
  // Other plugins, such as Query Monitor, also install a db.php.
  const hasSqliteDropin = /SQLITE_DB_DROPIN_VERSION|Plugin Name:\s*SQLite/i.test(
    readFileSafe(path.join(wpContentRoot, "db.php")) ?? ""
  );
  // Other tools also use the SQLite drop-in, so on its own it counts only in Studio's default sites folder.
  const isStudioSite =
    isSite &&
    (existsFile(path.join(repoRoot, "STUDIO.md")) ||
      existsFile(path.join(muPluginsDir, "99-studio-loader.php")) ||
      isListedStudioSite(repoRoot) ||
      (hasSqliteDropin && isInsideFolder(repoRoot, path.join(os.homedir(), "Studio"))));

  const phpunitXml = [];
  for (const candidate of ["phpunit.xml", "phpunit.xml.dist"]) {
    const full = path.join(repoRoot, candidate);
    if (existsFile(full)) phpunitXml.push(candidate);
  }

  const hasWpEnv =
    existsFile(path.join(repoRoot, ".wp-env.json")) ||
    existsFile(path.join(repoRoot, ".wp-env.override.json")) ||
    Boolean(packageJson?.devDependencies?.["@wordpress/env"] || packageJson?.dependencies?.["@wordpress/env"]);

  const hasPlaywright = Boolean(
    packageJson?.devDependencies?.["@playwright/test"] ||
      packageJson?.dependencies?.["@playwright/test"] ||
      packageJson?.devDependencies?.["@wordpress/e2e-test-utils-playwright"] ||
      packageJson?.dependencies?.["@wordpress/e2e-test-utils-playwright"]
  );

  const hasJest = Boolean(
    packageJson?.devDependencies?.jest ||
      packageJson?.dependencies?.jest ||
      packageJson?.devDependencies?.["@wordpress/jest-preset-default"] ||
      packageJson?.dependencies?.["@wordpress/jest-preset-default"]
  );

  const hasPhpUnit = phpunitXml.length > 0 || Boolean(composerJson?.requireDev?.phpunit || composerJson?.["require-dev"]?.phpunit);

  const signals = {
    paths: {
      repoRoot,
      wpContent: hasWpContentDir ? wpContent : null,
      pluginsDir: hasPluginsDir ? pluginsDir : null,
      themesDir: hasThemesDir ? themesDir : null,
      muPluginsDir: hasMuPluginsDir ? muPluginsDir : null,
    },
    isWpCoreCheckout,
    isGutenbergRepo,
    isAgentSkillsLibrary: isLibrary,
    isStudioSite,
    wpCliCommand: isStudioSite ? "studio wp" : "wp",
    hasWpContentDir,
    hasPluginsDir,
    hasThemesDir,
    hasMuPluginsDir,
    detectedPluginName,
    detectedThemeName,
    isBlockPlugin,
    isBlockTheme,
    usesInteractivityApi,
    usesAbilitiesApi,
    usesInnerBlocks,
    usesWpCli,
    performanceHints: {
      wpConfig: config.source,
      constants: config.constants,
      dropins: {
        objectCache: hasObjectCacheDropin,
        advancedCache: hasAdvancedCacheDropin,
        db: hasDbDropin,
        sunrise: hasSunriseDropin,
      },
      plugins: {
        queryMonitor: hasQueryMonitorPlugin,
        performanceLab: hasPerformanceLabPlugin,
      },
    },
    interactivityHints: {
      packageJson: pkgHasInteractivity,
      matches: interactivityScan.matches,
      scanTruncated: interactivityScan.truncated,
    },
    abilitiesHints: {
      packageJson: pkgHasAbilities,
      matches: abilitiesScan.matches,
      scanTruncated: abilitiesScan.truncated,
    },
    innerBlocksHints: {
      matches: innerBlocksScan.matches,
      scanTruncated: innerBlocksScan.truncated,
    },
    wpCliHints: {
      configFiles: wpCliConfigFiles.map((p) => path.relative(repoRoot, p)).slice(0, 50),
      configScanTruncated: wpCliConfigTruncated,
      composerJson: composerHasWpCli,
      matches: wpCliTokenScan.matches,
      scanTruncated: wpCliTokenScan.truncated,
    },
    blockJsonFiles: blockJsonFiles.map((p) => path.relative(repoRoot, p)).slice(0, 50),
    themeJsonFiles: themeJsonFiles.map((p) => path.relative(repoRoot, p)).slice(0, 50),
    scanTruncated,
  };

  const wpEnv = readWpEnvFolders(repoRoot);
  const { kind, primary } = detectKinds(repoRoot, signals, wpEnv);

  const versions = {
    wordpress: {
      core: guessWpCoreVersionFromCheckout(repoRoot),
    },
    gutenberg: guessGutenbergVersion(repoRoot),
  };

  const tooling = {
    php: {
      hasComposerJson: existsFile(path.join(repoRoot, "composer.json")),
      hasVendorDir: existsDir(path.join(repoRoot, "vendor")),
      phpunitXml,
    },
    node: {
      hasPackageJson: existsFile(path.join(repoRoot, "package.json")),
      packageManager,
      usesWordpressScripts,
    },
    tests: {
      hasPhpUnit,
      hasWpEnv,
      hasPlaywright,
      hasJest,
    },
  };

  let wpContentReport = null;
  const wpContentNotes = [];
  if (hasWpContentDir) {
    const { plugins, themes, truncated } = listWpContent(pluginsDir, themesDir);
    wpContentReport = { plugins, themes, activeTheme: null };
    if (isSite) {
      if (setsCustomContentDir(repoRoot)) {
        wpContentNotes.push(
          "wp-config.php sets WP_CONTENT_DIR, so WordPress may load plugins and themes from another folder than wp-content. Find that folder before using wpContent or defaultTarget."
        );
      }
      if (setsCustomPluginDir(repoRoot)) {
        wpContentNotes.push(
          "wp-config.php sets WP_PLUGIN_DIR, so WordPress may load plugins from another folder than wp-content/plugins. Find that folder before using wpContent.plugins or defaultTarget."
        );
      }
      const muOwners = [];
      for (const name of listDir(muPluginsDir)) {
        const dir = path.join(muPluginsDir, name);
        if (!existsDir(dir) || isAgentSkillsLibrary(dir)) continue;
        const blocks = countBlocks(dir);
        if (blocks.blockCount > 0) muOwners.push(`wp-content/mu-plugins/${name}`);
        if (blocks.truncated) truncated.push(`mu-plugins/${name}`);
      }
      if (muOwners.length > 0) {
        wpContentNotes.push(
          `Must-use plugins that contain blocks, not listed in blocks.owners: ${muOwners.join(", ")}. Check whether one of them owns the work before using defaultTarget.`
        );
      }
    }
    if (truncated.length > 0) wpContentNotes.push(`Block counts may be too low, the scan hit its limit in: ${truncated.join(", ")}.`);
    if (isSite) {
      const { activeTheme, note } = askActiveTheme(repoRoot, themesDir, isStudioSite);
      wpContentReport.activeTheme = activeTheme;
      if (note) wpContentNotes.push(note);
    }
  }

  const recommendations = buildRecommendations({
    repoRoot,
    primaryKind: primary,
    packageManager,
    packageJson,
    composerJson,
    tooling,
    signals,
    hasMovedWpContent,
    wpContent: wpContentReport,
    wpContentNotes,
  });

  const report = {
    tool: { name: "detect_wp_project", version: TOOL_VERSION },
    project: { kind, primary, notes: [] },
    signals,
    wpContent: wpContentReport,
    wpEnv,
    tooling,
    versions,
    recommendations,
  };

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main();
