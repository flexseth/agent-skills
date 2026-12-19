import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import tty from "node:tty";

const TOOL_VERSION = "0.2.0";
// The format of the saved file. Change it only when a released version changes the format.
const STATE_VERSION = 1;
const HISTORY_LIMIT = 100;
const WAYPOINTS_PER_CONTEXT = 10;
const RECENT_LIMIT = 4;
// A goal holds what can't be detected again: what the work is for and what it needs. Kept short so it
// reads at a glance in a list of contexts.
const GOAL_TEXT_LIMIT = 300;
const GOAL_ITEM_LIMIT = 200;
const GOAL_ITEMS = 10;
const GOAL_KEYS = ["text", "requirements", "doneWhen", "sources"];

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

// The command that reopens a session in each tool. --client takes the same names.
const RESUME_COMMANDS = { "claude-code": "claude --resume ", codex: "codex resume " };
const CLIENTS = Object.keys(RESUME_COMMANDS);

// What the script can't always find itself: which tool runs it, its session, and the folder it started in.
const CLIENT_OPTIONS = ["session", "client", "launch-dir"];

const COMMANDS = {
  show: [...CLIENT_OPTIONS],
  list: [...CLIENT_OPTIONS],
  history: ["limit"],
  set: ["path", "site", "environment", "inferred-from", "worktree", ...CLIENT_OPTIONS],
  save: ["note", "job", "context", "site", "site-path", ...CLIENT_OPTIONS],
  clear: [...CLIENT_OPTIONS],
  forget: ["context", ...CLIENT_OPTIONS],
  goal: ["context", "remove", ...CLIENT_OPTIONS],
};

const HELP = [
  "Usage: node wp_context.mjs <command> [--option=<value>]",
  "",
  "Remembers the WordPress contexts you work in: each git worktree the work happens in,",
  "or the site root when the work isn't in git, plus a history and saved waypoints.",
  "",
  "Commands:",
  "  show      The current context and the " + RECENT_LIMIT + " most recent ones, each with its goal and latest waypoint,",
  "            and the total number of saved contexts.",
  "  list      Every saved context, most recent first.",
  "  history   Recent selections, switches and saves. --limit=<n> (default 20).",
  "  set       Select a site and make it current:",
  "              --path=<folder> --site=<name> --environment=<value> --inferred-from=<value>",
  "              environment: " + ENVIRONMENTS.join(", "),
  "              inferred-from: " + INFERRED_FROM.join(" or "),
  "            Add --worktree=<folder> to select the git worktree holding that folder, on that site.",
  "            The folder must be in the site, or already saved as one of its contexts.",
  "  save      Save a waypoint: --note=<text> [--job=<text>] [--context=<id>] [--site=<name> --site-path=<folder>].",
  "            Without --context, it goes on the current context. --site and --site-path name the site",
  "            the work was done on; without them, the waypoint gets its context's site.",
  "  clear     Unset the current context. Saved contexts are kept.",
  "  forget    Remove a saved context with its waypoints and its goal: --context=<id, path or name>.",
  "  goal      Save the goal of the work on a context, read as JSON on stdin:",
  "              {\"text\": <text>, \"requirements\": [<text>], \"doneWhen\": <text>, \"sources\": [<text>]}",
  "            Only text is required. Up to " + GOAL_ITEMS + " requirements and " + GOAL_ITEMS + " sources. A new goal replaces the old one.",
  "            [--context=<id>]: without it, the goal goes on the current context.",
  "            --remove=yes removes the goal instead.",
  "",
  "Every command but history takes these, for what the script can't find itself:",
  "  --session=<id>         the session id, when it isn't in the environment.",
  "  --client=<name>        the tool running the script, " + CLIENTS.join(" or ") + ", when no such process is found",
  "                         above the script, as on Windows.",
  "  --launch-dir=<folder>  the folder the session started in, when it can't be read from a claude process",
  "                         above the script. A codex process's folder isn't read.",
  "                         save keeps it with the waypoint, so the resume command starts there.",
  "These commands report launchDir in their output: the folder the session started in, or null when it isn't known.",
  "",
  "State is stored in ~/.wp-agent-skills/contexts.json, or in the file named by WP_CONTEXT_FILE.",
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

function realOrNull(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

function isInsideOrSame(child, parent) {
  const rel = path.relative(parent, child);
  return rel === "" || (rel.split(path.sep)[0] !== ".." && !path.isAbsolute(rel));
}

// Notes about the saved file, added to whatever the command reports.
const readNotes = [];

function now() {
  return new Date().toISOString();
}

function getStateFile() {
  if (process.env.WP_CONTEXT_FILE) return path.resolve(process.env.WP_CONTEXT_FILE);
  return path.join(os.homedir(), ".wp-agent-skills", "contexts.json");
}

// The tools as ps shows them: the program, started from its bin link or as a native binary, or a
// JavaScript runtime running the tool's bin link or its npm package's entry script.
const CLIENT_PROGRAMS = { claude: "claude-code", codex: "codex" };
const RUNTIMES = ["node", "bun"];
const ENTRY_SCRIPTS = [
  ["claude-code", /[\\/]@anthropic-ai[\\/]claude-code[\\/]cli\.js$/],
  ["codex", /[\\/]@openai[\\/]codex[\\/]bin[\\/]codex\.js$/],
];

// The tool a process is, from its command line, or null. Only the program counts, so an editor or any
// other program with a file named claude or codex among its arguments isn't taken for the tool.
function clientOf(commandLine) {
  const [program = "", script = ""] = commandLine.split(/\s+/);
  const name = path.basename(program).toLowerCase();
  if (Object.hasOwn(CLIENT_PROGRAMS, name)) return CLIENT_PROGRAMS[name];
  if (!RUNTIMES.includes(name)) return null;
  const scriptName = path.basename(script).toLowerCase();
  if (Object.hasOwn(CLIENT_PROGRAMS, scriptName)) return CLIENT_PROGRAMS[scriptName];
  const entry = ENTRY_SCRIPTS.find(([, pattern]) => pattern.test(script));
  return entry ? entry[0] : null;
}

// The tool running this script, the nearest claude or codex process above it, and that process's id.
// A tool started from the other inherits the other's session variable, so the variables alone can't tell
// which one is running.
function findClientProcess() {
  if (process.platform === "win32") return null;
  let pid = process.ppid;
  for (let depth = 0; depth < 15 && pid > 1; depth += 1) {
    const result = spawnSync("ps", ["-o", "ppid=,args=", "-p", String(pid)], { encoding: "utf8", timeout: 2000 });
    const match = result.status === 0 ? result.stdout.trim().match(/^(\d+)\s+(.*)$/s) : null;
    if (!match) return null;
    const name = clientOf(match[2]);
    if (name) return { name, pid };
    pid = Number(match[1]);
  }
  return null;
}

// A process found above the script names the tool. --client is used only when none is found, and comes
// before the session variables because it is explicit.
function getClient(options, found) {
  const ids = { codex: process.env.CODEX_THREAD_ID, "claude-code": process.env.CLAUDE_CODE_SESSION_ID };
  // Without either, Codex first: a Codex started from Claude Code inherits CLAUDE_CODE_SESSION_ID.
  const guess = ids.codex ? "codex" : ids["claude-code"] ? "claude-code" : null;
  const name = found ? found.name : options.client ?? guess;
  return { name, session: options.session || (name && ids[name]) || null };
}

// The folder a process runs in, or null. The claude process keeps the folder it was started in as its own,
// even after its shell tool changes folders, and Claude Code finds a session again only from that folder.
function processFolder(pid) {
  let folder = null;
  if (process.platform === "linux") {
    try {
      folder = fs.readlinkSync("/proc/" + pid + "/cwd");
    } catch {
      return null;
    }
  } else {
    const result = spawnSync("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { encoding: "utf8", timeout: 2000 });
    const line = result.status === 0 ? result.stdout.split("\n").find((l) => l.startsWith("n")) : undefined;
    folder = line ? line.slice(1) : null;
  }
  // lsof writes a character it can't print as an escape, and Linux adds " (deleted)" to a removed folder,
  // so only a folder that exists as it was read is kept.
  return folder && path.isAbsolute(folder) && existsDir(folder) ? folder : null;
}

// The folder the session started in: read from a claude process, or else taken from --launch-dir.
// Only Claude Code's process has been seen to keep the folder it was started in. The Codex processes
// seen on a Mac don't: the one the VS Code extension runs is in /, and an app-server daemon is in the
// folder it was first started from, whichever session it serves.
// The folder read from the process wins, so a --launch-dir it overrides is named in a note.
function findLaunchDir(found, option, notes) {
  const detected = found && found.name === "claude-code" ? processFolder(found.pid) : null;
  const resolved = option === undefined ? null : path.resolve(expandHome(option));
  const given = resolved && (realOrNull(resolved) || resolved);
  if (detected && given && given !== detected) {
    notes.push("--launch-dir gives " + given + ", but the " + found.name + " process running this script started in " + detected + ", so that folder is used.");
  }
  return detected || given;
}

// --client and --launch-dir stand in for what the script can't find, so a bad value is refused before
// anything runs, rather than saved. That holds even when detection would override it.
function assertClientOptions(options) {
  if (options.client !== undefined) assertAllowed("client", options.client, CLIENTS);
  const launchDir = options["launch-dir"];
  if (launchDir === "") throw new Error("Missing a value for --launch-dir.");
  if (launchDir !== undefined && !existsDir(path.resolve(expandHome(launchDir)))) {
    throw new Error("--launch-dir is not an existing folder: " + launchDir);
  }
}

function shellQuote(value) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

// A character that doesn't print can't be pasted into a shell as it is shown. The JSON output escapes a
// control character and a terminal can act on one; a format character, such as a bidi override or a
// zero-width space, reorders or hides text; and a line or paragraph separator can break the line.
// \p{Cc} is the C0 and C1 controls and DEL, \p{Cf} the format characters, \p{Zl} and \p{Zp} the separators.
const hasUnprintable = (value) => /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);

// Claude Code finds a session only from the folder it was started in, so the command starts there: the
// waypoint's launch folder, or the folder save ran in for a waypoint saved before launchDir or without one.
// No command is offered rather than a wrong one. A session id that starts with "-" would be read as an
// option. A folder with a character that doesn't print gives no command rather than one without cd: run
// from another folder, Claude Code wouldn't find the session, and Codex could reopen it to work in the
// wrong folder.
function resumeCommand(waypoint) {
  const { client } = waypoint;
  if (!client || typeof client !== "object" || !isText(client.session) || !Object.hasOwn(RESUME_COMMANDS, client.name)) return null;
  if (client.session.startsWith("-") || hasUnprintable(client.session)) return null;
  const command = RESUME_COMMANDS[client.name] + shellQuote(client.session);
  const folder = isText(waypoint.launchDir) ? waypoint.launchDir : waypoint.cwd;
  if (!isText(folder)) return command;
  // Only a hand-edited file holds a folder that isn't absolute, and one such as "-P" would be read by cd as an option.
  return hasUnprintable(folder) || !path.isAbsolute(folder) ? null : "cd " + shellQuote(folder) + " && " + command;
}

function git(cwd, args) {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 10000 });
  if (result.status !== 0) return null;
  return result.stdout.trim() || null;
}

// In a repo with no commits HEAD doesn't resolve, but it still names its branch. A detached HEAD gives "HEAD".
function branchOf(folder) {
  return git(folder, ["rev-parse", "--abbrev-ref", "HEAD"]) ?? git(folder, ["symbolic-ref", "--short", "-q", "HEAD"]);
}

// The worktree holding a folder: its top folder, its shared git folder and its branch.
// --git-common-dir can be relative to the real folder, and git before 2.31 has no --path-format option,
// so it is asked from the top folder, which has its links resolved.
function findWorktree(folder) {
  const top = git(folder, ["rev-parse", "--show-toplevel"]);
  const topPath = top ? realOrNull(top) : null;
  if (!topPath) return null;
  const common = git(topPath, ["rev-parse", "--git-common-dir"]);
  return {
    path: topPath,
    repo: common ? realOrNull(path.resolve(topPath, common)) : null,
    branch: branchOf(topPath),
  };
}

function contextId(kind, folder) {
  return kind[0] + "-" + crypto.createHash("sha256").update(kind + ":" + folder).digest("hex").slice(0, 10);
}

function emptyState() {
  return { version: STATE_VERSION, current: null, contexts: [], history: [], waypoints: [] };
}

const isText = (value) => typeof value === "string" && value !== "";

// The fields of a context this version knows. Others, such as ones a newer version adds, are kept
// as they are, so this copy of the script doesn't drop them from the shared file.
const CONTEXT_KEYS = ["id", "kind", "path", "repo", "site", "sitePath", "environment", "inferredFrom", "sites", "firstUsedAt", "lastUsedAt", "uses", "goal"];

function unknownFields(context) {
  return Object.fromEntries(Object.entries(context).filter(([key]) => !CONTEXT_KEYS.includes(key)));
}

// Says what is wrong with a goal, or returns null. Input and the saved file share these limits,
// so a goal that was accepted always reads back.
function goalProblem(goal) {
  if (!goal || typeof goal !== "object" || Array.isArray(goal)) return "The goal must be a JSON object.";
  const textProblem = (name, value, limit) => {
    if (typeof value !== "string") return name + " must be a string.";
    if (value.trim() === "") return name + " is empty.";
    if (value.length > limit) return name + " is " + value.length + " characters long; the limit is " + limit + ".";
    return null;
  };
  const listProblem = (name, value) => {
    if (!Array.isArray(value)) return name + " must be a list of strings.";
    if (value.length > GOAL_ITEMS) return name + " has " + value.length + " items; the limit is " + GOAL_ITEMS + ".";
    for (const [index, item] of value.entries()) {
      const problem = textProblem(name + " item " + (index + 1), item, GOAL_ITEM_LIMIT);
      if (problem) return problem;
    }
    return null;
  };
  return textProblem("text", goal.text, GOAL_TEXT_LIMIT)
    || (goal.requirements === undefined ? null : listProblem("requirements", goal.requirements))
    || (goal.doneWhen === undefined || goal.doneWhen === null ? null : textProblem("doneWhen", goal.doneWhen, GOAL_TEXT_LIMIT))
    || (goal.sources === undefined ? null : listProblem("sources", goal.sources));
}

// Only the fields a goal has, in a stable order. at and client are added when it is saved.
function goalFields(goal) {
  return {
    text: goal.text.trim(),
    requirements: (goal.requirements || []).map((item) => item.trim()),
    doneWhen: isText(goal.doneWhen) ? goal.doneWhen.trim() : null,
    sources: (goal.sources || []).map((item) => item.trim()),
  };
}

// A saved goal is kept only when it is whole; a broken one is set aside without losing its context.
function cleanGoal(goal) {
  if (goal === undefined || goal === null) return { goal: null, broken: false };
  if (goalProblem(goal) || !isText(goal.at)) return { goal: null, broken: true };
  const client = goal.client && typeof goal.client === "object" && !Array.isArray(goal.client) ? goal.client : null;
  return { goal: { ...goalFields(goal), at: goal.at, client }, broken: false };
}

// Drops entries that miss a required field, so a hand-edited or partly written file can still be read.
function cleanState(state) {
  let dropped = 0;
  let brokenGoals = 0;
  const keep = (items, isValid) => {
    const list = Array.isArray(items) ? items : [];
    const valid = list.filter((item) => item && typeof item === "object" && isValid(item));
    dropped += list.length - valid.length;
    return valid;
  };
  const contexts = keep(state.contexts, (c) => isText(c.id) && (c.kind === "site" || c.kind === "worktree") && isText(c.path) && isText(c.site) && isText(c.sitePath))
    .map((c) => {
      const context = {
        id: c.id, kind: c.kind, path: c.path, repo: isText(c.repo) ? c.repo : null,
        site: c.site, sitePath: c.sitePath,
        environment: ENVIRONMENTS.includes(c.environment) ? c.environment : "web-root",
        inferredFrom: INFERRED_FROM.includes(c.inferredFrom) ? c.inferredFrom : "flag",
        sites: Array.isArray(c.sites) ? c.sites.filter(isText) : [],
        firstUsedAt: isText(c.firstUsedAt) ? c.firstUsedAt : null,
        lastUsedAt: isText(c.lastUsedAt) ? c.lastUsedAt : null,
        uses: Number.isInteger(c.uses) && c.uses > 0 ? c.uses : 0,
        goal: null,
        ...unknownFields(c),
      };
      const cleaned = cleanGoal(c.goal);
      context.goal = cleaned.goal;
      if (cleaned.broken) brokenGoals += 1;
      if (!context.sites.includes(context.sitePath)) context.sites.push(context.sitePath);
      return context;
    });
  const ids = new Set(contexts.map((c) => c.id));
  const next = { ...state, version: STATE_VERSION, contexts };
  next.waypoints = keep(state.waypoints, (w) => isText(w.id) && isText(w.context) && isText(w.at) && isText(w.note) && ids.has(w.context));
  next.history = keep(state.history, (h) => isText(h.at) && isText(h.action)).map((h) => ({ ...h, context: isText(h.context) ? h.context : null }));
  next.current = isText(state.current) ? state.current : null;
  if (brokenGoals > 0) {
    readNotes.push("Ignored " + brokenGoals + " saved " + (brokenGoals === 1 ? "goal" : "goals") + " with missing or invalid fields. Their contexts are kept, and the goal is removed at the next change.");
  }
  if (dropped > 0) readNotes.push("Skipped " + dropped + " saved " + (dropped === 1 ? "entry" : "entries") + " with missing or invalid fields. They are removed at the next change.");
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
  if (state.version !== STATE_VERSION) {
    const found = state.version === undefined ? "has no version" : "has version " + JSON.stringify(state.version);
    throw new Error(file + " " + found + "; this script reads only version " + STATE_VERSION + ".");
  }
  if (state.current !== undefined && state.current !== null && typeof state.current !== "string") {
    throw new Error(file + " looks like a file from version 0.1.0, since its current selection is an object; this script reads only the new format.");
  }
  return cleanState(state);
}

// Holds a lock file while the state is read, changed and written, so that two sessions writing at once
// can't drop each other's changes. A lock is never taken over: one left by a crash is deleted by hand.
function withLock(file, fn) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const lock = file + ".lock";
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      fs.closeSync(fs.openSync(lock, "wx"));
      break;
    } catch (err) {
      if (err.code !== "EEXIST") throw new Error("Could not lock " + file + ": " + err.message);
    }
    if (Date.now() > deadline) {
      throw new Error(file + " is locked by another session. Try again, or delete " + lock + " if no session is using it.");
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  try {
    return fn();
  } finally {
    fs.rmSync(lock, { force: true });
  }
}

function readForWrite(file) {
  try {
    return readState(file);
  } catch (err) {
    throw new Error(err.message + " It was left unchanged; fix or move it, then try again.");
  }
}

// Writes a temporary file and renames it, so a reader never sees half a file. Only the user can read it.
function writeState(file, state) {
  state.history = state.history.slice(-HISTORY_LIMIT);
  const kept = [];
  for (const context of state.contexts) {
    kept.push(...state.waypoints.filter((w) => w.context === context.id).slice(-WAYPOINTS_PER_CONTEXT));
  }
  state.waypoints = kept.sort((a, b) => a.at.localeCompare(b.at));
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + "." + process.pid + ".tmp";
  // A leftover temp file could keep looser permissions, so start from a new one.
  fs.rmSync(temp, { force: true });
  fs.writeFileSync(temp, JSON.stringify(state, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  fs.renameSync(temp, file);
}

function contextName(context) {
  if (!context) return null;
  return context.kind === "worktree" ? path.basename(context.path) + " on " + context.site : context.site;
}

// Stores the name too, so an entry still reads well after its context is forgotten.
// A save names the waypoint's site, which can differ from the context's latest one.
function record(state, action, contextIdValue, client, site) {
  const found = state.contexts.find((c) => c.id === contextIdValue);
  const name = contextName(found && site ? { ...found, site } : found);
  state.history.push({ at: now(), context: contextIdValue, name, action, cwd: process.cwd(), client });
}

function byRecent(a, b) {
  return (b.lastUsedAt || "").localeCompare(a.lastUsedAt || "");
}

function describe(state, context, client) {
  const waypoints = state.waypoints.filter((w) => w.context === context.id);
  const latest = waypoints.at(-1) || null;
  // Waypoints saved before they recorded their site get the context's.
  const own = latest && isText(latest.site) && isText(latest.sitePath);
  const waypointSite = latest && (own ? { site: latest.site, sitePath: latest.sitePath } : { site: context.site, sitePath: context.sitePath });
  const pathAvailable = existsDir(context.path);
  const siteAvailable = existsDir(context.sitePath);
  const waypointSiteAvailable = Boolean(waypointSite) && existsDir(waypointSite.sitePath);
  // The branch is still reported when only the site is gone.
  const branchNow = pathAvailable && context.kind === "worktree" ? branchOf(context.path) : null;
  return {
    ...context,
    available: pathAvailable && siteAvailable,
    // A shared worktree can still be picked from the latest waypoint's site when its own last site is gone.
    selectable: pathAvailable && (siteAvailable || waypointSiteAvailable),
    siteAvailable,
    branchNow,
    waypoints: waypoints.length,
    latestWaypoint: latest && {
      ...latest,
      ...waypointSite,
      siteAvailable: waypointSiteAvailable,
      resume: resumeCommand(latest),
      fromOtherSession: Boolean(latest.client && latest.client.session && latest.client.session !== client.session),
    },
  };
}

function findContexts(state, query) {
  const wanted = query.trim();
  // Only a query that looks like a path is one, so a folder in the working folder can't take a name's place.
  const looksLikePath = path.isAbsolute(wanted) || wanted.includes("/") || wanted.includes(path.sep) || /^[.~]/.test(wanted);
  const asPath = looksLikePath ? path.resolve(expandHome(wanted)) : null;
  // Saved paths have their links resolved, so resolve the query too.
  const realPath = asPath ? realOrNull(asPath) : null;
  const exact = state.contexts.filter((c) => c.id === wanted || (asPath && (c.path === asPath || c.path === realPath)));
  if (exact.length > 0) return exact;
  const lower = wanted.toLowerCase();
  return state.contexts.filter((c) => c.site.toLowerCase() === lower || path.basename(c.path).toLowerCase() === lower);
}

function show(file, options, client) {
  let state;
  try {
    state = readState(file);
  } catch (err) {
    return { current: null, recent: [], total: 0, notes: [err.message + " It was ignored and left unchanged."] };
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
    } else if (described.kind === "worktree" && existsDir(saved.path)) {
      notes.push("The root of the current context is gone: " + saved.sitePath + ". Its worktree is still at " + saved.path + ".");
    } else {
      notes.push("The folder of the current context is not available, so it was ignored: " + saved.path);
    }
  }
  const recent = [...state.contexts].sort(byRecent).slice(0, RECENT_LIMIT).map((c) => describe(state, c, client));
  return { current, recent, total: state.contexts.length, notes };
}

function list(file, options, client) {
  let state;
  try {
    state = readState(file);
  } catch (err) {
    return { current: null, contexts: [], notes: [err.message + " It was ignored and left unchanged."] };
  }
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
  const notes = [];

  // The site is always given, so a worktree is never recorded under whichever site happens to be current.
  const missing = siteKeys.filter((k) => !options[k]);
  if (missing.length > 0) throw new Error("Missing a value for " + missing.map((k) => "--" + k).join(", ") + ".");
  assertAllowed("environment", options.environment, ENVIRONMENTS);
  assertAllowed("inferred-from", options["inferred-from"], INFERRED_FROM);
  const siteFolder = path.resolve(expandHome(options.path));
  if (!existsDir(siteFolder)) throw new Error("--path is not an existing folder: " + options.path);
  const siteInfo = { site: options.site, sitePath: fs.realpathSync.native(siteFolder), environment: options.environment, inferredFrom: options["inferred-from"] };

  let kind = "site";
  let contextPath = siteInfo.sitePath;
  let repo = null;
  if (options.worktree) {
    const folder = path.resolve(expandHome(options.worktree));
    if (!existsDir(folder)) throw new Error("--worktree is not an existing folder: " + options.worktree);
    const worktree = findWorktree(folder);
    // A plugin can be a link to a repo outside the site, so the folder counts as given, before links are resolved.
    const real = realOrNull(folder);
    const inSite = [siteFolder, siteInfo.sitePath].some((root) => isInsideOrSame(folder, root) || (real && isInsideOrSame(real, root)));
    const savedForSite = worktree && state.contexts.some((c) => c.path === worktree.path && c.sites.includes(siteInfo.sitePath));
    if (!inSite && !savedForSite) {
      throw new Error("--worktree is not in the site at " + siteInfo.sitePath + ": " + options.worktree + ". Pass the folder inside the site, such as wp-content/plugins/<name>.");
    }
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
  // One context per folder: a site root that is also a git worktree stays one entry.
  let context = state.contexts.find((c) => c.path === contextPath);
  if (!context) {
    context = { id, kind, path: contextPath, repo, sites: [], firstUsedAt: stamp, uses: 0 };
    state.contexts.push(context);
  }
  if (kind === "worktree") context.kind = "worktree";
  Object.assign(context, siteInfo, { repo: repo || context.repo || null, lastUsedAt: stamp, uses: (context.uses || 0) + 1 });
  if (!context.sites.includes(siteInfo.sitePath)) context.sites.push(siteInfo.sitePath);
  // Keep a stable key order for readers.
  const ordered = {
    id: context.id, kind: context.kind, path: context.path, repo: context.repo,
    site: context.site, sitePath: context.sitePath, environment: context.environment, inferredFrom: context.inferredFrom,
    sites: context.sites, firstUsedAt: context.firstUsedAt, lastUsedAt: context.lastUsedAt, uses: context.uses,
    // Selecting a context again must not lose its goal.
    goal: context.goal || null,
    ...unknownFields(context),
  };
  state.contexts[state.contexts.indexOf(context)] = ordered;
  state.current = context.id;
  record(state, before && before.id !== context.id ? "switch" : "select", context.id, client);
  writeState(file, state);
  return { current: describe(state, ordered, client), notes };
}

// An empty --context, such as from a failed substitution, is refused rather than taken as missing,
// because the current context may belong to another session.
function assertContextOption(options) {
  if (options.context === "") throw new Error("--context needs a context id.");
}

// A session passes the context it selected, because another session may have changed the current one since.
// Without --context, the current context is used.
function targetContext(state, options) {
  const id = options.context ?? state.current;
  const context = state.contexts.find((c) => c.id === id);
  if (!context && options.context) throw new Error("No saved context has the id \"" + options.context + "\". Run list to see them.");
  if (!context) throw new Error("No context is current. Select one with set first.");
  return context;
}

// The context a command wrote to, and the current one, which can differ when --context names another.
function contextAndCurrent(state, context, client) {
  const current = state.contexts.find((c) => c.id === state.current);
  return { context: describe(state, context, client), current: current ? describe(state, current, client) : null };
}

function save(file, options, client) {
  if (!options.note || !options.note.trim()) throw new Error("save needs --note=<text>.");
  assertContextOption(options);
  if ((options.site === undefined) !== (options["site-path"] === undefined)) throw new Error("Pass --site and --site-path together, or neither.");
  if (options.site === "" || options["site-path"] === "") throw new Error("Missing a value for --site or --site-path.");
  const state = readForWrite(file);
  const context = targetContext(state, options);
  const stamp = now();
  const branch = existsDir(context.path) ? branchOf(context.path) : null;
  // One worktree can be used from several sites, and the context holds only the latest, so the waypoint records its own.
  const sitePath = options["site-path"] && path.resolve(expandHome(options["site-path"]));
  const site = sitePath ? { site: options.site, sitePath: realOrNull(sitePath) || sitePath } : { site: context.site, sitePath: context.sitePath };
  const waypoint = {
    id: "w-" + crypto.createHash("sha256").update(context.id + stamp + options.note).digest("hex").slice(0, 10),
    context: context.id,
    at: stamp,
    note: options.note.trim(),
    job: options.job ? options.job.trim() : null,
    ...site,
    branch,
    // The folder save ran in, and the one the session started in, which the resume command needs. The
    // two differ when the session's shell has changed folders. launchDir is null when it isn't known.
    cwd: process.cwd(),
    launchDir: options.launchDir ?? null,
    client,
  };
  state.waypoints.push(waypoint);
  context.lastUsedAt = stamp;
  record(state, "save", context.id, client, site.site);
  writeState(file, state);
  const notes = waypoint.launchDir ? [] : [
    "The folder this session started in isn't known, so a resume command for this waypoint starts in the folder save ran in, "
    + waypoint.cwd + ". Pass --launch-dir=<folder> to set the folder the session started in.",
  ];
  return { ...contextAndCurrent(state, context, client), waypoint, notes };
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

// How long to wait for stdin to close. A writer that never closes fails here instead of hanging.
const STDIN_TIMEOUT_MS = 30000;

// Reads fd 0 to its end. Anything that opens process.stdin, such as importing node:process, which reads
// every getter, can make a pipe on fd 0 non-blocking. A read then fails with EAGAIN while a slow writer
// has sent nothing yet, so EAGAIN means "no data yet": wait a little and read again.
function readStdin() {
  const deadline = Date.now() + STDIN_TIMEOUT_MS;
  const chunks = [];
  const chunk = Buffer.alloc(65536);
  for (;;) {
    let bytes;
    try {
      bytes = fs.readSync(0, chunk, 0, chunk.length, null);
    } catch (err) {
      if (err.code !== "EAGAIN") throw err;
      if (Date.now() > deadline) {
        throw new Error("stdin was still open after " + STDIN_TIMEOUT_MS / 1000 + " seconds. Pass the JSON with a heredoc or a pipe that closes.");
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      continue;
    }
    if (bytes === 0) break;
    chunks.push(Buffer.from(chunk.subarray(0, bytes)));
  }
  return Buffer.concat(chunks).toString("utf8");
}

// Reads the goal before the lock is taken, so a slow writer on stdin can't hold the lock,
// and checks it first, so bad input never reaches the saved file.
function readGoalInput() {
  // tty.isatty doesn't open process.stdin, so it tells a terminal apart without touching the stream.
  if (tty.isatty(0)) throw new Error("goal reads the goal as JSON on stdin, and none was given. Pipe it in or use a heredoc.");
  const text = readStdin();
  if (text.trim() === "") throw new Error("goal needs the goal as JSON on stdin, and stdin was empty.");
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Error("The goal on stdin is not valid JSON.");
  }
  // Refuse unknown keys, so a misspelled field such as done_when isn't lost without a word.
  // Checked first, so that a goal key, as in the old format, gets a hint instead of "text must be a string".
  const unknown = input && typeof input === "object" && !Array.isArray(input) ? Object.keys(input).filter((key) => !GOAL_KEYS.includes(key)) : [];
  if (unknown.length > 0) {
    const hint = unknown.includes("goal") ? " The goal's sentence goes in text." : "";
    throw new Error("The goal has unknown fields: " + unknown.join(", ") + ". Use only " + GOAL_KEYS.join(", ") + "." + hint + " Nothing was changed.");
  }
  const problem = goalProblem(input);
  if (problem) throw new Error(problem + " Nothing was changed.");
  return goalFields(input);
}

function goal(file, options, client) {
  if (options.remove !== undefined && options.remove !== "yes") throw new Error("Use --remove=yes to remove the goal.");
  assertContextOption(options);
  const state = readForWrite(file);
  // The same choice of context as save.
  const context = targetContext(state, options);
  const previous = context.goal;
  if (options.remove === "yes") {
    if (!previous) return { ...contextAndCurrent(state, context, client), removed: null, notes: ["This context has no goal, so nothing was changed."] };
    context.goal = null;
    record(state, "goal-remove", context.id, client);
    writeState(file, state);
    return { ...contextAndCurrent(state, context, client), removed: previous, notes: [] };
  }
  const stamp = now();
  context.goal = { ...options.goal, at: stamp, client };
  context.lastUsedAt = stamp;
  record(state, "goal", context.id, client);
  writeState(file, state);
  return { ...contextAndCurrent(state, context, client), replaced: previous, notes: [] };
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
  const handlers = { show, list, history, set, save, clear, forget, goal };
  if (!Object.hasOwn(handlers, command ?? "")) {
    const names = Object.keys(handlers).join(", ");
    throw new Error((command ? "Unknown command \"" + command + "\"" : "Missing a command") + ". Use " + names + ", or --help.");
  }
  const options = parseOptions(command, args);
  assertClientOptions(options);
  if (command === "goal") assertContextOption(options);
  if (command === "goal" && options.remove === undefined) options.goal = readGoalInput();
  const file = getStateFile();
  const found = findClientProcess();
  const client = getClient(options, found);
  // A process found above the script wins over --client and --launch-dir, so a value it overrides is
  // named in a note rather than dropped without a word.
  const overridden = [];
  if (found && options.client !== undefined && options.client !== found.name) {
    overridden.push("--client gives " + options.client + ", but the process running this script is " + found.name + ", so " + found.name + " is used.");
  }
  // Every command that takes --launch-dir reports the launch folder, so an agent can pass the option
  // before a save needs it. save keeps it with the waypoint. It is kept out of client, which is stored.
  if (COMMANDS[command].includes("launch-dir")) options.launchDir = findLaunchDir(found, options["launch-dir"], overridden);
  const launch = options.launchDir === undefined ? {} : { launchDir: options.launchDir };
  const writes = ["set", "save", "clear", "forget", "goal"].includes(command);
  const result = writes ? withLock(file, () => handlers[command](file, options, client)) : handlers[command](file, options, client);
  const notes = [...(result.notes || []), ...overridden, ...readNotes];
  const report = { tool: { name: "wp_context", version: TOOL_VERSION }, file, client, ...launch, ...result, notes };
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}

try {
  main();
} catch (err) {
  process.stderr.write("wp_context: " + err.message + "\n");
  process.exitCode = 1;
}
