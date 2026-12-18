import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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

function statSafe(p) {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

function existsDir(p) {
  const st = statSafe(p);
  return Boolean(st && st.isDirectory());
}

function readFileSafe(p, maxBytes = 128 * 1024) {
  try {
    const buf = fs.readFileSync(p);
    if (buf.byteLength > maxBytes) return buf.subarray(0, maxBytes).toString("utf8");
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

function findFilesRecursive(repoRoot, predicate, { maxFiles = 6000, maxDepth = 10 } = {}) {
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

    for (const ent of entries) {
      const fullPath = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (DEFAULT_IGNORES.has(ent.name)) continue;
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

function parsePluginHeader(contents) {
  // WordPress reads plugin headers from the top of the file. We only need key fields.
  const header = {};
  const pairs = [
    ["Plugin Name", "name"],
    ["Plugin URI", "uri"],
    ["Description", "description"],
    ["Version", "version"],
    ["Author", "author"],
    ["Author URI", "authorUri"],
    ["Text Domain", "textDomain"],
    ["Domain Path", "domainPath"],
  ];
  for (const [label, key] of pairs) {
    const m = contents.match(new RegExp(`^\\s*\\*?\\s*${label}:\\s*(.+)\\s*$`, "im"));
    if (m) header[key] = m[1].trim();
  }
  if (!header.name) return null;
  return header;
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

function isPhp(p) {
  return p.toLowerCase().endsWith(".php");
}

function listPhp(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((ent) => ent.isFile() && isPhp(ent.name))
      .map((ent) => path.join(dir, ent.name));
  } catch {
    return [];
  }
}

function listDirs(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((ent) => ent.isDirectory() && !DEFAULT_IGNORES.has(ent.name))
      .map((ent) => path.join(dir, ent.name));
  } catch {
    return [];
  }
}

// A full site: read headers only where WordPress does, so core files and
// drop-ins such as wp-content/db.php are not reported as plugins.
function sitePluginFiles(repoRoot) {
  const pluginsDir = path.join(repoRoot, "wp-content", "plugins");
  const muDir = path.join(repoRoot, "wp-content", "mu-plugins");
  const files = [...listPhp(pluginsDir)];
  for (const dir of listDirs(pluginsDir)) files.push(...listPhp(dir));
  const mustUse = new Set(listPhp(muDir));
  return { files: [...files, ...mustUse], mustUse };
}

function isWordPressSite(repoRoot) {
  return existsDir(path.join(repoRoot, "wp-includes")) || Boolean(statSafe(path.join(repoRoot, "wp-load.php")));
}

function main() {
  const repoRoot = getRepoRoot(process.argv.slice(2));
  const notes = [];
  let phpFiles;
  let truncated = false;
  let mustUse = new Set();
  let scope = "folder";

  if (isWordPressSite(repoRoot) && existsDir(path.join(repoRoot, "wp-content", "plugins"))) {
    scope = "site";
    ({ files: phpFiles, mustUse } = sitePluginFiles(repoRoot));
  } else {
    if (isWordPressSite(repoRoot)) {
      notes.push("This site has no wp-content/plugins folder; it may set its own content folder in wp-config.php. Scanned the whole folder except wp-admin and wp-includes.");
    }
    ({ results: phpFiles, truncated } = findFilesRecursive(repoRoot, isPhp, { maxFiles: 5000, maxDepth: 10 }));
    phpFiles = phpFiles.filter((p) => !/^wp-(admin|includes)(\/|\\)/.test(path.relative(repoRoot, p)));
  }

  const plugins = [];

  for (const phpPath of phpFiles) {
    const txt = readFileSafe(phpPath);
    if (!txt) continue;
    if (!/Plugin Name:/i.test(txt)) continue;
    const header = parsePluginHeader(txt);
    if (!header) continue;
    plugins.push({
      pluginFile: path.relative(repoRoot, phpPath),
      ...header,
      ...(mustUse.has(phpPath) ? { mustUse: true } : {}),
    });
  }

  const report = {
    tool: { name: "detect_plugins", version: "0.1.0" },
    repoRoot,
    scope,
    truncated,
    count: plugins.length,
    plugins,
    notes,
  };

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main();

