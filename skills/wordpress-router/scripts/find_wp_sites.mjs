import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const TOOL_VERSION = "0.1.0";

const MAX_DEPTH = 4;
const STUDIO_TIMEOUT_MS = 15000;
const SCAN_IGNORES = new Set(["node_modules", ".git"]);
const CORE_DIRS = new Set(["wp-admin", "wp-content", "wp-includes"]);

const HOME = os.homedir();
const STUDIO_DIR = path.join(HOME, "Studio");
const LOCAL_DIR = path.join(HOME, "Local Sites");
const LOCAL_SITE_SUBDIR = path.join("app", "public");

const WEB_ROOTS = [
  ...(process.platform === "win32"
    ? [
        { environment: "mamp", dir: "C:\\MAMP\\htdocs" },
        { environment: "xampp", dir: "C:\\xampp\\htdocs" },
        { environment: "wampserver", dir: "C:\\wamp64\\www" },
        { environment: "laragon", dir: "C:\\laragon\\www" },
      ]
    : [
        { environment: "mamp", dir: "/Applications/MAMP/htdocs" },
        { environment: "xampp", dir: "/Applications/XAMPP/xamppfiles/htdocs" },
        { environment: "xampp", dir: "/opt/lampp/htdocs" },
        { environment: "web-root", dir: "/var/www" },
        { environment: "web-root", dir: "/srv/www" },
        { environment: "web-root", dir: "/opt/wordpress" },
      ]),
  { environment: "web-root", dir: path.join(HOME, "Sites") },
  { environment: "web-root", dir: path.join(HOME, "www") },
];

const KNOWN_DIRS = [{ environment: "studio", dir: STUDIO_DIR }, { environment: "local", dir: LOCAL_DIR }, ...WEB_ROOTS];

const HELP = `Usage: node find_wp_sites.mjs [options]

Finds WordPress sites on this machine and prints them as JSON. It only reads; it changes nothing.

By default it checks the current folder and its parents, then Studio, Local and common web roots.
A site in the list has WordPress files. That doesn't mean it is running.

Options:
  --roots=<a,b>  Scan only these folders, ${MAX_DEPTH} levels deep
  --help         Show this help

For tests, WP_SITE_ROOTS=<a,b> does the same as --roots when --roots is not given.
`;

function existsFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

// Resolves symlinks, so that one site found in two ways is listed once.
function canonicalPath(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

// Shells often leave the ~ in --roots=~/folder as it is, and Local writes it in sites.json.
function expandHome(p) {
  return p.replace(/^~(?=$|[\\/])/, () => HOME);
}

function isInside(child, parent) {
  const relative = path.relative(parent, child);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function isWpInstall(dir) {
  return existsFile(path.join(dir, "wp-load.php")) && existsFile(path.join(dir, "wp-includes", "version.php"));
}

function hasWpEnvConfig(dir) {
  return existsFile(path.join(dir, ".wp-env.json"));
}

function readDir(dir, notes) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    notes.push(err.code === "ENOENT" ? `Folder not found: ${dir}` : `Could not read ${dir} (${err.code}).`);
    return [];
  }
}

function guessEnvironment(dir) {
  const known = KNOWN_DIRS.find((k) => isInside(dir, canonicalPath(k.dir)));
  if (known) return known.environment;
  return hasWpEnvConfig(dir) ? "wp-env" : "web-root";
}

// A Local site's files are in <site>/app/public, so its folder name is two levels up.
function guessName(dir) {
  const suffix = path.sep + LOCAL_SITE_SUBDIR;
  const named = dir.endsWith(suffix) ? dir.slice(0, -suffix.length) : dir;
  return path.basename(named) || named;
}

// The first source to report a path wins, so sources that know a site's real name go first.
function addSite(sites, dir, { name, environment } = {}) {
  const sitePath = canonicalPath(dir);
  if (sites.has(sitePath)) return;
  sites.set(sitePath, {
    name: name || guessName(sitePath),
    path: sitePath,
    environment: environment ?? guessEnvironment(sitePath),
  });
}

function scanForSites(root, { sites, notes, maxDepth = MAX_DEPTH }) {
  const queue = [{ dir: root, depth: 0 }];

  while (queue.length > 0) {
    const { dir, depth } = queue.shift();
    const isSite = isWpInstall(dir);
    if (isSite) addSite(sites, dir);
    if (depth === maxDepth) continue;

    for (const ent of readDir(dir, notes)) {
      const fullPath = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (SCAN_IGNORES.has(ent.name) || (isSite && CORE_DIRS.has(ent.name))) continue;
        queue.push({ dir: fullPath, depth: depth + 1 });
      } else if (ent.isSymbolicLink() && isWpInstall(fullPath)) {
        // Web roots often link to a site elsewhere. Check the link itself, but don't scan what is behind it.
        addSite(sites, fullPath);
      }
    }
  }
}

// Returns null when the output holds no site list. Studio can print progress text before the JSON.
function parseStudioSites(output) {
  for (let i = output.indexOf("["); i !== -1; i = output.indexOf("[", i + 1)) {
    try {
      const list = JSON.parse(output.slice(i));
      if (Array.isArray(list)) return list;
    } catch {
      // Not the start of the JSON; try the next bracket.
    }
  }
  return null;
}

function findStudioSites({ sites, notes }) {
  const result = spawnSync("studio", ["list", "--format", "json"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: STUDIO_TIMEOUT_MS,
    killSignal: "SIGKILL",
    maxBuffer: 16 * 1024 * 1024,
    // On Windows the command is a .cmd or .bat file, which only runs through a shell.
    shell: process.platform === "win32",
    windowsHide: true,
  });

  const list = result.status === 0 ? parseStudioSites(result.stdout) : null;
  if (!list) {
    const reason = result.error?.code ?? (result.status === 0 ? "no site list in its output" : `exit code ${result.status}`);
    notes.push(`Studio: "studio list" did not work (${reason}), so ${STUDIO_DIR} was checked instead.`);
    scanForSites(STUDIO_DIR, { sites, notes, maxDepth: 1 });
    return;
  }

  for (const site of list) {
    if (typeof site?.path !== "string") continue;
    if (isWpInstall(site.path)) addSite(sites, site.path, { name: site.name, environment: "studio" });
    else notes.push(`Studio: no WordPress files found for "${site.name}" at ${site.path}.`);
  }
}

function getLocalSitesFile() {
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA ?? path.join(HOME, "AppData", "Roaming"), "Local", "sites.json");
  }
  if (process.platform === "darwin") return path.join(HOME, "Library", "Application Support", "Local", "sites.json");
  return path.join(HOME, ".config", "Local", "sites.json");
}

function findLocalSites({ sites, notes }) {
  const sitesFile = getLocalSitesFile();
  let registered = [];
  try {
    registered = Object.values(JSON.parse(fs.readFileSync(sitesFile, "utf8")) ?? {});
  } catch (err) {
    notes.push(`Local: could not read ${sitesFile} (${err.code ?? "invalid JSON"}).`);
  }

  for (const site of registered) {
    if (typeof site?.path !== "string") continue;
    const dir = path.join(expandHome(site.path), LOCAL_SITE_SUBDIR);
    if (isWpInstall(dir)) addSite(sites, dir, { name: site.name, environment: "local" });
    else notes.push(`Local: no WordPress files found for "${site.name}" at ${dir}.`);
  }

  // sites.json can be missing sites that are in the folder, so always check the folder too.
  for (const ent of readDir(LOCAL_DIR, notes)) {
    const dir = path.join(LOCAL_DIR, ent.name, LOCAL_SITE_SUBDIR);
    if (isWpInstall(dir)) addSite(sites, dir, { environment: "local" });
  }
}

function findEnclosingSites(cwd, { sites }) {
  let dir = cwd;
  while (true) {
    if (isWpInstall(dir)) addSite(sites, dir);
    // The project folder is the root to work in, not the WordPress copy that wp-env generates for it.
    else if (hasWpEnvConfig(dir)) addSite(sites, dir, { environment: "wp-env" });

    const parent = path.dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}

// Sites that enclose the current folder come first, nearest first. The rest are in name order.
function sortSites(sites, cwd) {
  const enclosingLength = (site) => (isInside(cwd, site.path) ? site.path.length : 0);
  return sites.sort(
    (a, b) =>
      enclosingLength(b) - enclosingLength(a) || a.name.localeCompare(b.name, "en") || a.path.localeCompare(b.path, "en")
  );
}

function parseRoots(value) {
  const roots = value
    .split(",")
    .map((root) => root.trim())
    .filter(Boolean);
  return roots.length > 0 ? roots : null;
}

function parseArgs(argv) {
  const args = { roots: null, help: false };
  for (const a of argv) {
    if (a === "--help" || a === "-h") args.help = true;
    else if (a.startsWith("--roots=")) {
      args.roots = parseRoots(a.slice("--roots=".length));
      if (!args.roots) throw new Error("--roots needs at least one folder.");
    } else throw new Error(`Unknown argument "${a}". Use --roots=<a,b> or --help.`);
  }
  args.roots ??= parseRoots(process.env.WP_SITE_ROOTS ?? "");
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(HELP);
    return;
  }

  const cwd = canonicalPath(process.cwd());
  const sites = new Map();
  const notes = [];

  if (args.roots) {
    for (const root of args.roots) scanForSites(path.resolve(expandHome(root)), { sites, notes });
  } else {
    findStudioSites({ sites, notes });
    findLocalSites({ sites, notes });
    findEnclosingSites(cwd, { sites });
    for (const { dir } of WEB_ROOTS) scanForSites(dir, { sites, notes });
  }

  const report = {
    tool: { name: "find_wp_sites", version: TOOL_VERSION },
    cwd,
    sites: sortSites([...sites.values()], cwd),
    notes,
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

try {
  main();
} catch (err) {
  process.stderr.write(`find_wp_sites: ${err.message}\n`);
  process.exitCode = 1;
}
