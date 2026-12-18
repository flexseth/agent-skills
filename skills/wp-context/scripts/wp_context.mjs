import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const TOOL_VERSION = "0.2.0";
const STATE_VERSION = 2;
const HISTORY_LIMIT = 100;
const WAYPOINTS_PER_CONTEXT = 10;
const RECENT_LIMIT = 4;

// "web-root" is a plain web root, or a site whose folder matches no known provider.
const ENVIRONMENTS = [
  "studio",
  "playground",
  "wp-env",
  "docker",
  "local",
  "mamp",
  "xampp",
  "wampserver",
  "laragon",
  "web-root",
];

// Only explicit choices are saved. A root found from the cwd or from memory is announced, not stored.
const INFERRED_FROM = ["flag", "prompt-user"];

const COMMANDS = {
  show: [],
  list: [],
  history: ["limit"],
  set: ["path", "site", "environment", "inferred-from", "worktree", "session"],
  save: ["note", "job", "session"],
  clear: ["session"],
  forget: ["context", "session"],
};

const HELP = [
  "Usage: node wp_context.mjs <command> [--option=<value>]",
  "",
  "Remembers the WordPress contexts you work in: each git worktree the work happens in,",
  "or the site root when the work isn't in git, plus a history and saved waypoints.",
  "",
  "Commands:",
  "  show      The current context and the " + RECENT_LIMIT + " most recent ones, each with its latest waypoint.",
  "  list      Every saved context, most recent first.",
  "  history   Recent selections, switches and saves. --limit=<n> (default 20).",
  "  set       Select a site and make it current:",
  "              --path=<folder> --site=<name> --environment=<value> --inferred-from=<value>",
  "              environment: " + ENVIRONMENTS.join(", "),
  "              inferred-from: " + INFERRED_FROM.join(" or "),
  "            Add --worktree=<folder> to select the git worktree holding that folder, on that site.",
  "            --worktree=<folder> alone uses the current context's site.",
  "  save      Save a waypoint for the current context: --note=<text> [--job=<text>].",
  "  clear     Unset the current context. Saved contexts are kept.",
  "  forget    Remove a saved context and its waypoints: --context=<id, path or name>.",
  "",
  "set, save, clear and forget take --session=<id> when the session id isn't in the environment.",
  "",
  "State is stored in ~/.wp-agent-skills/context.json, or in the file named by WP_CONTEXT_FILE.",
  "",
].join("\n");

function existsDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function expandHome(p) {
  return p.replace(/^~(?=$|[\\/])/, () => os.homedir());
}

function now() {
  return new Date().toISOString();
}

function getStateFile() {
  if (process.env.WP_CONTEXT_FILE) return path.resolve(process.env.WP_CONTEXT_FILE);
  return path.join(os.homedir(), ".wp-agent-skills", "context.json");
}

// Codex first: a Codex started from Claude Code inherits CLAUDE_CODE_SESSION_ID.
function getClient(sessionOption) {
  if (process.env.CODEX_THREAD_ID) {
    return { name: "codex", session: sessionOption || process.env.CODEX_THREAD_ID };
  }
  if (process.env.CLAUDE_CODE_SESSION_ID) {
    return { name: "claude-code", session: sessionOption || process.env.CLAUDE_CODE_SESSION_ID };
  }
  return { name: null, session: sessionOption || null };
}

function resumeCommand(client) {
  if (!client || !client.session) return null;
  if (client.name === "codex") return "codex resume " + client.session;
  if (client.name === "claude-code") return "claude --resume " + client.session;
  return null;
}

function git(cwd, args) {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 10000 });
  if (result.status !== 0) return null;
  return result.stdout.trim() || null;
}

// The worktree holding a folder: its top folder, its shared git folder and its branch.
function findWorktree(folder) {
  const top = git(folder, ["rev-parse", "--show-toplevel"]);
  if (!top) return null;
  const common = git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  return {
    path: fs.realpathSync.native(top),
    repo: common ? fs.realpathSync.native(common) : null,
    branch: git(folder, ["rev-parse", "--abbrev-ref", "HEAD"]),
  };
}

function contextId(kind, folder) {
  return kind[0] + "-" + crypto.createHash("sha256").update(kind + ":" + folder).digest("hex").slice(0, 10);
}

function emptyState() {
  return { version: STATE_VERSION, current: null, contexts: [], history: [], waypoints: [] };
}

// Returns a version 2 state. A version 1 file becomes one site context.
function upgrade(state, file) {
  if (state.version === STATE_VERSION) {
    for (const key of ["contexts", "history", "waypoints"]) {
      if (!Array.isArray(state[key])) state[key] = [];
    }
    if (state.current !== null && typeof state.current !== "string") state.current = null;
    return state;
  }
  if (state.version !== undefined && state.version !== 1) {
    throw new Error(file + " has version " + JSON.stringify(state.version) + "; this script supports versions 1 and " + STATE_VERSION + ".");
  }
  const { version, current, ...rest } = state;
  const next = { ...rest, ...emptyState() };
  const old = current;
  if (old && typeof old.path === "string" && typeof old.site === "string" && path.isAbsolute(old.path)) {
    const id = contextId("site", old.path);
    next.contexts.push({
      id,
      kind: "site",
      path: old.path,
      repo: null,
      site: old.site,
      sitePath: old.path,
      environment: ENVIRONMENTS.includes(old.environment) ? old.environment : "web-root",
      inferredFrom: INFERRED_FROM.includes(old.inferredFrom) ? old.inferredFrom : "flag",
      sites: [old.path],
      firstUsedAt: null,
      lastUsedAt: null,
      uses: 1,
    });
    next.current = id;
  }
  return next;
}

// Returns an empty state when nothing has been stored yet. Throws when the file can't be read.
function readState(file) {
  let contents;
  try {
    contents = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return emptyState();
    throw new Error("Could not read " + file + ": " + err.message);
  }
  if (contents.trim() === "") return emptyState();
  let state;
  try {
    state = JSON.parse(contents);
  } catch {
    throw new Error(file + " is not valid JSON.");
  }
  if (state === null || typeof state !== "object" || Array.isArray(state)) {
    throw new Error(file + " does not hold a JSON object.");
  }
  return upgrade(state, file);
}

function readForWrite(file) {
  try {
    return readState(file);
  } catch (err) {
    throw new Error(err.message + " It was left unchanged; fix or move it, then try again.");
  }
}

// Writes a temporary file and renames it, so a reader never sees half a file.
function writeState(file, state) {
  state.history = state.history.slice(-HISTORY_LIMIT);
  const kept = [];
  for (const context of state.contexts) {
    kept.push(...state.waypoints.filter((w) => w.context === context.id).slice(-WAYPOINTS_PER_CONTEXT));
  }
  state.waypoints = kept.sort((a, b) => a.at.localeCompare(b.at));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + "." + process.pid + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(state, null, 2) + "\n");
  fs.renameSync(temp, file);
}

function contextName(context) {
  if (!context) return null;
  return context.kind === "worktree" ? path.basename(context.path) + " on " + context.site : context.site;
}

// Stores the name too, so an entry still reads well after its context is forgotten.
function record(state, action, contextIdValue, client) {
  const name = contextName(state.contexts.find((c) => c.id === contextIdValue));
  state.history.push({ at: now(), context: contextIdValue, name, action, cwd: process.cwd(), client });
}

function byRecent(a, b) {
  return (b.lastUsedAt || "").localeCompare(a.lastUsedAt || "");
}

function describe(state, context, client) {
  const waypoints = state.waypoints.filter((w) => w.context === context.id);
  const latest = waypoints.at(-1) || null;
  const available = existsDir(context.path);
  const branchNow = available && context.kind === "worktree" ? git(context.path, ["rev-parse", "--abbrev-ref", "HEAD"]) : null;
  return {
    ...context,
    available,
    siteAvailable: existsDir(context.sitePath),
    branchNow,
    waypoints: waypoints.length,
    latestWaypoint: latest && {
      ...latest,
      resume: resumeCommand(latest.client),
      fromOtherSession: Boolean(latest.client && latest.client.session && latest.client.session !== client.session),
    },
  };
}

function findContexts(state, query) {
  const wanted = query.trim();
  const asPath = path.isAbsolute(expandHome(wanted)) ? path.resolve(expandHome(wanted)) : null;
  const exact = state.contexts.filter((c) => c.id === wanted || c.path === asPath);
  if (exact.length > 0) return exact;
  const lower = wanted.toLowerCase();
  return state.contexts.filter((c) => c.site.toLowerCase() === lower || path.basename(c.path).toLowerCase() === lower);
}

function show(file, options, client) {
  let state;
  try {
    state = readState(file);
  } catch (err) {
    return { current: null, recent: [], notes: [err.message + " It was ignored and left unchanged."] };
  }
  const notes = [];
  let current = null;
  const saved = state.contexts.find((c) => c.id === state.current);
  if (!state.current) {
    notes.push("No context is current.");
  } else if (!saved) {
    notes.push("The current context is missing from the saved list, so it was ignored.");
  } else {
    const described = describe(state, saved, client);
    if (described.available) {
      current = described;
    } else if (described.kind === "worktree" && described.siteAvailable) {
      notes.push("The worktree folder of the current context is gone: " + saved.path + ". Its site, " + saved.site + ", is still at " + saved.sitePath + ".");
    } else {
      notes.push("The folder of the current context is not available, so it was ignored: " + saved.path);
    }
  }
  const recent = [...state.contexts].sort(byRecent).slice(0, RECENT_LIMIT).map((c) => describe(state, c, client));
  return { current, recent, notes };
}

function list(file, options, client) {
  const state = readState(file);
  return { current: state.current, contexts: [...state.contexts].sort(byRecent).map((c) => describe(state, c, client)), notes: [] };
}

function history(file, options) {
  const state = readState(file);
  const limit = options.limit ? Number.parseInt(options.limit, 10) : 20;
  if (!Number.isInteger(limit) || limit < 1) throw new Error("--limit must be a positive whole number.");
  const entries = state.history.slice(-limit).reverse();
  return { history: entries, notes: [] };
}

function assertAllowed(name, value, allowed) {
  if (allowed.includes(value)) return;
  throw new Error("Unknown --" + name + " value \"" + value + "\". Use one of: " + allowed.join(", ") + ".");
}

function set(file, options, client) {
  const state = readForWrite(file);
  const before = state.contexts.find((c) => c.id === state.current) || null;
  const siteKeys = ["path", "site", "environment", "inferred-from"];
  const given = siteKeys.filter((k) => options[k]);
  const notes = [];

  let siteInfo;
  if (given.length === 0 && options.worktree) {
    if (!before) throw new Error("--worktree alone needs a current context to take the site from. Add --path, --site, --environment and --inferred-from.");
    siteInfo = { site: before.site, sitePath: before.sitePath, environment: before.environment, inferredFrom: before.inferredFrom };
  } else {
    const missing = siteKeys.filter((k) => !options[k]);
    if (missing.length > 0) throw new Error("Missing a value for " + missing.map((k) => "--" + k).join(", ") + ".");
    assertAllowed("environment", options.environment, ENVIRONMENTS);
    assertAllowed("inferred-from", options["inferred-from"], INFERRED_FROM);
    const folder = expandHome(options.path);
    if (!existsDir(folder)) throw new Error("--path is not an existing folder: " + options.path);
    siteInfo = { site: options.site, sitePath: fs.realpathSync.native(folder), environment: options.environment, inferredFrom: options["inferred-from"] };
  }

  let kind = "site";
  let contextPath = siteInfo.sitePath;
  let repo = null;
  if (options.worktree) {
    const folder = expandHome(options.worktree);
    if (!existsDir(folder)) throw new Error("--worktree is not an existing folder: " + options.worktree);
    const worktree = findWorktree(folder);
    if (worktree) {
      kind = "worktree";
      contextPath = worktree.path;
      repo = worktree.repo;
    } else {
      notes.push("The folder is not in a git repository, so the site is the context: " + options.worktree);
    }
  }

  const id = contextId(kind, contextPath);
  const stamp = now();
  let context = state.contexts.find((c) => c.id === id);
  if (!context) {
    context = { id, kind, path: contextPath, repo, sites: [], firstUsedAt: stamp, uses: 0 };
    state.contexts.push(context);
  }
  Object.assign(context, siteInfo, { repo: repo || context.repo || null, lastUsedAt: stamp, uses: (context.uses || 0) + 1 });
  if (!context.sites.includes(siteInfo.sitePath)) context.sites.push(siteInfo.sitePath);
  // Keep a stable key order for readers.
  const ordered = {
    id: context.id, kind: context.kind, path: context.path, repo: context.repo,
    site: context.site, sitePath: context.sitePath, environment: context.environment, inferredFrom: context.inferredFrom,
    sites: context.sites, firstUsedAt: context.firstUsedAt, lastUsedAt: context.lastUsedAt, uses: context.uses,
  };
  state.contexts[state.contexts.indexOf(context)] = ordered;
  state.current = id;
  record(state, before && before.id !== id ? "switch" : "select", id, client);
  writeState(file, state);
  return { current: describe(state, ordered, client), notes };
}

function save(file, options, client) {
  if (!options.note || !options.note.trim()) throw new Error("save needs --note=<text>.");
  const state = readForWrite(file);
  const context = state.contexts.find((c) => c.id === state.current);
  if (!context) throw new Error("No context is current. Select one with set first.");
  const stamp = now();
  const branch = existsDir(context.path) ? git(context.path, ["rev-parse", "--abbrev-ref", "HEAD"]) : null;
  const waypoint = {
    id: "w-" + crypto.createHash("sha256").update(context.id + stamp + options.note).digest("hex").slice(0, 10),
    context: context.id,
    at: stamp,
    note: options.note.trim(),
    job: options.job ? options.job.trim() : null,
    branch,
    cwd: process.cwd(),
    client,
  };
  state.waypoints.push(waypoint);
  context.lastUsedAt = stamp;
  record(state, "save", context.id, client);
  writeState(file, state);
  return { current: describe(state, context, client), waypoint, notes: [] };
}

function clear(file, options, client) {
  if (!fs.existsSync(file)) return { current: null, notes: ["Nothing was saved."] };
  const state = readForWrite(file);
  if (!state.current) return { current: null, notes: ["No context was current."] };
  record(state, "clear", state.current, client);
  state.current = null;
  writeState(file, state);
  return { current: null, notes: ["Saved contexts were kept. Use forget to remove one."] };
}

function forget(file, options, client) {
  if (!options.context) throw new Error("forget needs --context=<id, path or name>.");
  const state = readForWrite(file);
  const matches = findContexts(state, options.context);
  if (matches.length === 0) throw new Error("No saved context matches \"" + options.context + "\".");
  if (matches.length > 1) {
    throw new Error("Several saved contexts match \"" + options.context + "\"; use one of these ids: " + matches.map((c) => c.id + " (" + c.path + ")").join(", ") + ".");
  }
  const [context] = matches;
  const removed = state.waypoints.filter((w) => w.context === context.id).length;
  record(state, "forget", context.id, client);
  state.contexts = state.contexts.filter((c) => c.id !== context.id);
  state.waypoints = state.waypoints.filter((w) => w.context !== context.id);
  if (state.current === context.id) state.current = null;
  writeState(file, state);
  return { forgotten: context, waypointsRemoved: removed, current: state.current, notes: [] };
}

function parseOptions(command, args) {
  const allowed = COMMANDS[command];
  const options = {};
  for (const arg of args) {
    const match = arg.match(/^--([^=]+)=(.*)$/s);
    if (!match || !allowed.includes(match[1])) {
      const usage = allowed.length > 0 ? "Use " + allowed.map((name) => "--" + name + "=<value>").join(", ") + "." : command + " takes no options.";
      throw new Error("Unexpected argument \"" + arg + "\". " + usage);
    }
    options[match[1]] = match[2].trim();
  }
  return options;
}

function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "--help" || args.includes("--help")) {
    process.stdout.write(HELP);
    return;
  }
  const handlers = { show, list, history, set, save, clear, forget };
  if (!Object.hasOwn(handlers, command ?? "")) {
    const names = Object.keys(handlers).join(", ");
    throw new Error((command ? "Unknown command \"" + command + "\"" : "Missing a command") + ". Use " + names + ", or --help.");
  }
  const options = parseOptions(command, args);
  const file = getStateFile();
  const client = getClient(options.session);
  const result = handlers[command](file, options, client);
  const report = { tool: { name: "wp_context", version: TOOL_VERSION }, file, client, ...result };
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}

try {
  main();
} catch (err) {
  process.stderr.write("wp_context: " + err.message + "\n");
  process.exitCode = 1;
}
