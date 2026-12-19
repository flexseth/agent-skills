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

function isReadableFile(p) {
  try {
    fs.accessSync(p, fs.constants.R_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

// Reads a theme header as WordPress does: from the first 8 KB, in any comment style.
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

// True when WordPress would call the theme in this folder a block theme, as WP_Theme::is_block_theme() does: it has
// templates/index.html, or the older block-templates/index.html. Each file is looked for as WP_Theme::get_file_path()
// does: in the theme's own folder, and when it is not there, in the parent theme folder beside it that the Template
// header of its style.css names. theme.json, parts/ and other files in templates/ play no part. WordPress looks only
// one level up, so a theme that names itself, or a loop of Template headers, ends here.
// The same function is in wp-project-triage/scripts/detect_wp_project.mjs.
function isBlockThemeFolder(dir) {
  const template = readHeader(path.join(dir, "style.css"), "Template");
  const parent =
    template && template !== "." && template !== ".." && !/[\\/]/.test(template) ? path.join(path.dirname(dir), template) : dir;
  return ["templates/index.html", "block-templates/index.html"].some((file) => {
    const own = path.join(dir, file);
    return isReadableFile(parent === dir || fs.existsSync(own) ? own : path.join(parent, file));
  });
}

function readJsonSafe(p) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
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

// Describes the theme in themeDir. themeJson is null and hasThemeJson is false when the folder has no theme.json.
function summarizeTheme(repoRoot, themeDir) {
  const themeJsonPath = path.join(themeDir, "theme.json");
  const hasThemeJson = Boolean(statSafe(themeJsonPath)?.isFile());
  const json = hasThemeJson ? readJsonSafe(themeJsonPath) : null;
  const rootDir = path.relative(repoRoot, themeDir) || ".";

  const templatesDir = path.join(repoRoot, rootDir, "templates");
  const partsDir = path.join(repoRoot, rootDir, "parts");
  const patternsDir = path.join(repoRoot, rootDir, "patterns");
  const stylesDir = path.join(repoRoot, rootDir, "styles");

  const hasTemplates = existsDir(templatesDir);
  const hasParts = existsDir(partsDir);

  return {
    themeRoot: rootDir,
    themeJson: hasThemeJson ? path.relative(repoRoot, themeJsonPath) : null,
    hasThemeJson,
    version: typeof json?.version === "number" ? json.version : null,
    hasTemplates,
    hasParts,
    hasPatterns: existsDir(patternsDir),
    hasStyles: existsDir(stylesDir),
    isBlockTheme: isBlockThemeFolder(path.join(repoRoot, rootDir)),
  };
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

  // A folder is listed when it has a theme.json, or when it is a theme folder (a style.css with a Theme Name header)
  // that WordPress would call a block theme. A block theme does not need a theme.json.
  const { results: files, truncated } = findFilesRecursive(
    repoRoot,
    (p) => ["theme.json", "style.css"].includes(path.basename(p)),
    { maxFiles: 8000, maxDepth: 12 }
  );

  // A folder with both files is listed once.
  const themeDirs = new Set();
  for (const file of files) {
    const dir = path.dirname(file);
    if (themeDirs.has(dir)) continue;
    if (path.basename(file) === "style.css" && !(readHeader(file, "Theme Name") && isBlockThemeFolder(dir))) continue;
    themeDirs.add(dir);
  }

  const themes = [...themeDirs].map((dir) => summarizeTheme(repoRoot, dir));

  const report = {
    tool: { name: "detect_block_themes", version: "0.1.0" },
    repoRoot,
    truncated,
    count: themes.length,
    themes,
  };

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main();

