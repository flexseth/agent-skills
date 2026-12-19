// Tests for skills/wp-context/scripts/wp_context.mjs: one case per Copilot finding on PR #12,
// then the goal command, which stores the goal and requirements of the work on a context,
// then what a waypoint records to resume its session: the tool, the session and its launch folder.
// Each case runs the real script with HOME and WP_CONTEXT_FILE in a new temporary folder.
// Run with: node --test shared/scripts/test-wp-context.mjs
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../skills/wp-context/scripts/wp_context.mjs");
const temps = [];
after(() => {
  for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true });
});

// A temporary home with a state file that doesn't exist yet, in a folder that doesn't exist yet.
function sandbox() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wp-context-test-")));
  temps.push(home);
  const env = { ...process.env, HOME: home, WP_CONTEXT_FILE: path.join(home, "state", "contexts.json") };
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.CODEX_THREAD_ID;
  return { home, file: env.WP_CONTEXT_FILE, env };
}

function run(box, ...args) {
  return runIn(box, box.home, ...args);
}

function runIn(box, cwd, ...args) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { env: box.env, encoding: "utf8", cwd });
  return { status: result.status, stderr: result.stderr, json: result.status === 0 ? JSON.parse(result.stdout) : null };
}

// The script finds the tool running it by asking ps about the processes above it, one at a time, with
// "ps -o ppid=,args= -p <pid>". A fake ps first on PATH makes a case run the same inside Claude Code,
// which is a real parent, and on CI, which has none.
function fakePs(box, script) {
  const bin = path.join(box.home, "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "ps"), "#!/bin/sh\n" + script + "\n", { mode: 0o755 });
  box.env = { ...box.env, PATH: bin + path.delimiter + box.env.PATH };
  return box;
}

const NO_PROCESS = "exit 1";

function makeSite(box, name) {
  const folder = path.join(box.home, "sites", name);
  fs.mkdirSync(path.join(folder, "wp-content", "plugins"), { recursive: true });
  return folder;
}

function select(box, name) {
  const result = run(box, "set", "--path=" + makeSite(box, name), "--site=" + name, "--environment=web-root", "--inferred-from=flag");
  assert.equal(result.status, 0, result.stderr);
  return result.json.current.id;
}

const mode = (p) => fs.statSync(p).mode & 0o777;

test("finding 2: the state file is 0600 and its folder 0700", () => {
  const box = sandbox();
  select(box, "alpha");
  assert.equal(mode(box.file), 0o600);
  assert.equal(mode(path.dirname(box.file)), 0o700);
});

// The script names its temp file after its process id. A shell that execs node keeps its own id,
// so the file planted at <file>.$$.tmp is the one the script will use.
function runWithPlanted(box, plant, ...args) {
  const command = "umask 022; " + plant + '; exec "$0" "$@"';
  return spawnSync("sh", ["-c", command, process.execPath, SCRIPT, ...args], { env: box.env, encoding: "utf8", cwd: box.home });
}

test("finding 2: a leftover temp file doesn't loosen permissions", () => {
  const box = sandbox();
  const site = makeSite(box, "alpha");
  fs.mkdirSync(path.dirname(box.file), { mode: 0o700 });
  const result = runWithPlanted(box, 'echo old > "$WP_CONTEXT_FILE.$$.tmp"; chmod 644 "$WP_CONTEXT_FILE.$$.tmp"',
    "set", "--path=" + site, "--site=alpha", "--environment=web-root", "--inferred-from=flag");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(mode(box.file), 0o600);
});

test("finding 2: a symlinked temp file isn't written through", () => {
  const box = sandbox();
  const site = makeSite(box, "alpha");
  const target = path.join(box.home, "target.txt");
  fs.writeFileSync(target, "untouched\n");
  fs.mkdirSync(path.dirname(box.file), { mode: 0o700 });
  const result = runWithPlanted(box, 'ln -s "$HOME/target.txt" "$WP_CONTEXT_FILE.$$.tmp"',
    "set", "--path=" + site, "--site=alpha", "--environment=web-root", "--inferred-from=flag");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(target, "utf8"), "untouched\n");
  assert.ok(fs.lstatSync(box.file).isFile());
  assert.equal(mode(box.file), 0o600);
});

test("format: a file with another version, or none, is refused and left unchanged", () => {
  for (const contents of ['{"version":2,"current":null,"contexts":[],"history":[],"waypoints":[]}\n', '{"site":{"path":"/tmp"}}\n']) {
    const box = sandbox();
    const site = makeSite(box, "alpha");
    fs.mkdirSync(path.dirname(box.file), { mode: 0o700 });
    fs.writeFileSync(box.file, contents);
    const shown = run(box, "show");
    assert.equal(shown.status, 0, shown.stderr);
    assert.match(shown.json.notes.join(" "), /reads only version 1/);
    const set = run(box, "set", "--path=" + site, "--site=alpha", "--environment=web-root", "--inferred-from=flag");
    assert.equal(set.status, 1);
    assert.match(set.stderr, /left unchanged/);
    assert.equal(fs.readFileSync(box.file, "utf8"), contents);
  }
});

test("format: list reports a refused file as empty, with the note show gives, and leaves it unchanged", () => {
  const old = JSON.stringify({ version: 1, current: { site: "alpha", path: "/tmp", environment: "web-root", inferredFrom: "flag" } }) + "\n";
  for (const contents of ['{"version":2,"current":null,"contexts":[],"history":[],"waypoints":[]}\n', old]) {
    const box = sandbox();
    fs.mkdirSync(path.dirname(box.file), { mode: 0o700 });
    fs.writeFileSync(box.file, contents);
    const shown = run(box, "show");
    assert.equal(shown.status, 0, shown.stderr);
    const listed = run(box, "list");
    assert.equal(listed.status, 0, listed.stderr);
    assert.equal(listed.json.current, null);
    assert.deepEqual(listed.json.contexts, []);
    assert.match(listed.json.notes.join(" "), /ignored and left unchanged/);
    assert.deepEqual(listed.json.notes, shown.json.notes);
    assert.equal(fs.readFileSync(box.file, "utf8"), contents);
  }
});

test("finding 8: save --context puts the waypoint on that context, not the current one", () => {
  const box = sandbox();
  const a = select(box, "alpha");
  const b = select(box, "beta");
  assert.notEqual(a, b);
  const saved = run(box, "save", "--context=" + a, "--note=done in A");
  assert.equal(saved.status, 0, saved.stderr);
  assert.equal(saved.json.waypoint.context, a);
  assert.equal(saved.json.context.id, a);
  assert.equal(saved.json.current.id, b);
  const listed = run(box, "list").json;
  assert.equal(listed.current, b);
  assert.equal(listed.contexts.find((c) => c.id === a).waypoints, 1);
  assert.equal(listed.contexts.find((c) => c.id === b).waypoints, 0);
});

test("finding 8: save with an unknown --context fails", () => {
  const box = sandbox();
  select(box, "alpha");
  const saved = run(box, "save", "--context=s-0000000000", "--note=x");
  assert.equal(saved.status, 1);
  assert.match(saved.stderr, /No saved context has the id/);
});

test("finding 1: an old lock is not taken over", () => {
  const box = sandbox();
  const site = makeSite(box, "alpha");
  const lock = box.file + ".lock";
  fs.mkdirSync(path.dirname(box.file), { mode: 0o700 });
  fs.writeFileSync(lock, "");
  const old = new Date(Date.now() - 10 * 60 * 1000);
  fs.utimesSync(lock, old, old);
  const set = run(box, "set", "--path=" + site, "--site=alpha", "--environment=web-root", "--inferred-from=flag");
  assert.equal(set.status, 1);
  assert.ok(set.stderr.includes(lock), set.stderr);
  assert.ok(fs.existsSync(lock));
  assert.ok(!fs.existsSync(box.file));
});

test("finding 3: show reports the total next to the four recent contexts", () => {
  const box = sandbox();
  for (const name of ["a", "b", "c", "d", "e", "f"]) select(box, name);
  const shown = run(box, "show");
  assert.equal(shown.status, 0, shown.stderr);
  assert.equal(shown.json.total, 6);
  assert.equal(shown.json.recent.length, 4);
});

test("finding 6: a worktree context whose site folder is gone is not available", () => {
  const box = sandbox();
  const site = makeSite(box, "alpha");
  const repo = path.join(box.home, "repos", "my-plugin");
  fs.mkdirSync(repo, { recursive: true });
  const init = spawnSync("git", ["init", "-q", repo], { env: box.env, encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);
  const link = path.join(site, "wp-content", "plugins", "my-plugin");
  fs.symlinkSync(repo, link);
  const set = run(box, "set", "--path=" + site, "--site=alpha", "--environment=web-root", "--inferred-from=flag", "--worktree=" + link);
  assert.equal(set.status, 0, set.stderr);
  assert.equal(set.json.current.kind, "worktree");
  const id = set.json.current.id;
  fs.rmSync(site, { recursive: true, force: true });
  const listed = run(box, "list").json;
  const context = listed.contexts.find((c) => c.id === id);
  assert.equal(context.available, false);
  assert.equal(context.siteAvailable, false);
  const shown = run(box, "show").json;
  assert.equal(shown.current, null);
  assert.match(shown.notes.join(" "), /root of the current context is gone/);
  assert.ok(shown.notes.join(" ").includes(set.json.current.sitePath));
  assert.ok(shown.notes.join(" ").includes(set.json.current.path));
});

test("format: fields of a context this version doesn't know are kept through set, save and clear", () => {
  const box = sandbox();
  const id = select(box, "alpha");
  const site = path.join(box.home, "sites", "alpha");
  const future = { kept: ["as", "is"], n: 1 };
  const state = JSON.parse(fs.readFileSync(box.file, "utf8"));
  state.contexts[0].futureField = future;
  // A known field is still checked: an unknown environment becomes web-root.
  state.contexts[0].environment = "not-an-environment";
  fs.writeFileSync(box.file, JSON.stringify(state));
  const saved = () => JSON.parse(fs.readFileSync(box.file, "utf8")).contexts.find((c) => c.id === id);
  const steps = [
    ["set", "--path=" + site, "--site=alpha", "--environment=web-root", "--inferred-from=flag"],
    ["save", "--context=" + id, "--note=x"],
    ["clear"],
  ];
  for (const args of steps) {
    const result = run(box, ...args);
    assert.equal(result.status, 0, args[0] + ": " + result.stderr);
    assert.deepEqual(saved().futureField, future, args[0]);
  }
  select(box, "beta");
  assert.deepEqual(saved().futureField, future);
  assert.equal(saved().environment, "web-root");
  assert.equal(run(box, "list").json.contexts.find((c) => c.id === id).futureField.n, 1);
});

// Finding 4 is SKILL.md and welcome.md wording, checked by reading.
test("finding 5: set refuses a plugin folder that doesn't exist yet", () => {
  const box = sandbox();
  const site = makeSite(box, "alpha");
  const set = run(box, "set", "--path=" + site, "--site=alpha", "--environment=web-root", "--inferred-from=flag",
    "--worktree=" + path.join(site, "wp-content", "plugins", "not-scaffolded"));
  assert.equal(set.status, 1);
  assert.match(set.stderr, /--worktree is not an existing folder/);
});

test("review 2, finding 1: a 0.1.0 file with an object as current is refused and left unchanged", () => {
  const box = sandbox();
  const site = makeSite(box, "alpha");
  fs.mkdirSync(path.dirname(box.file), { mode: 0o700 });
  const old = JSON.stringify({ version: 1, current: { site: "alpha", path: site, environment: "web-root", inferredFrom: "flag" } }) + "\n";
  fs.writeFileSync(box.file, old);
  const shown = run(box, "show");
  assert.equal(shown.status, 0, shown.stderr);
  assert.equal(shown.json.current, null);
  assert.match(shown.json.notes.join(" "), /0\.1\.0/);
  const set = run(box, "set", "--path=" + site, "--site=alpha", "--environment=web-root", "--inferred-from=flag");
  assert.equal(set.status, 1);
  assert.match(set.stderr, /left unchanged/);
  assert.equal(fs.readFileSync(box.file, "utf8"), old);
  fs.writeFileSync(box.file, JSON.stringify({ version: 1, current: null }) + "\n");
  const empty = run(box, "show");
  assert.equal(empty.status, 0, empty.stderr);
  assert.equal(empty.json.current, null);
  assert.equal(empty.json.total, 0);
  assert.match(empty.json.notes.join(" "), /No context is current/);
});

test("review 2, finding 5: a waypoint's client with a bad session or name gives no resume command", () => {
  // Without a tool process, the waypoint has no launch folder, so the command starts in its cwd.
  const box = fakePs(sandbox(), NO_PROCESS);
  const id = select(box, "alpha");
  const saved = run(box, "save", "--context=" + id, "--note=x");
  assert.equal(saved.status, 0, saved.stderr);
  const cases = [
    [{ name: "claude-code", session: 123 }, null],
    [{ name: "constructor", session: "abc" }, null],
    [{ name: "__proto__", session: "abc" }, null],
    [{ name: "claude-code", session: "abc" }, "cd '" + box.home + "' && claude --resume 'abc'"],
  ];
  for (const [client, resume] of cases) {
    const state = JSON.parse(fs.readFileSync(box.file, "utf8"));
    state.waypoints[0].client = client;
    fs.writeFileSync(box.file, JSON.stringify(state));
    const shown = run(box, "show");
    assert.equal(shown.status, 0, shown.stderr);
    assert.equal(shown.json.recent[0].latestWaypoint.resume, resume);
    const listed = run(box, "list");
    assert.equal(listed.status, 0, listed.stderr);
    assert.equal(listed.json.contexts[0].latestWaypoint.resume, resume);
  }
});

function gitIn(box, cwd, ...args) {
  const result = spawnSync("git", ["-C", cwd, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { env: box.env, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

// A repo in the sandbox, linked into the site's plugins folder.
function linkedRepo(box, site, name) {
  const repo = path.join(box.home, "repos", name);
  fs.mkdirSync(repo, { recursive: true });
  gitIn(box, repo, "init", "-q", "-b", "main");
  const link = path.join(site, "wp-content", "plugins", name);
  fs.symlinkSync(repo, link);
  return { repo, link };
}

test("review 2, finding 6: a repo with no commits still reports its branch", () => {
  const box = sandbox();
  const site = makeSite(box, "alpha");
  const { repo, link } = linkedRepo(box, site, "new-plugin");
  const set = run(box, "set", "--path=" + site, "--site=alpha", "--environment=web-root", "--inferred-from=flag", "--worktree=" + link);
  assert.equal(set.status, 0, set.stderr);
  assert.equal(set.json.current.kind, "worktree");
  assert.equal(set.json.current.branchNow, "main");
  const saved = run(box, "save", "--context=" + set.json.current.id, "--note=x");
  assert.equal(saved.status, 0, saved.stderr);
  assert.equal(saved.json.waypoint.branch, "main");
  gitIn(box, repo, "commit", "-q", "--allow-empty", "-m", "first");
  gitIn(box, repo, "checkout", "-q", "--detach");
  const detached = run(box, "save", "--context=" + set.json.current.id, "--note=y");
  assert.equal(detached.status, 0, detached.stderr);
  assert.equal(detached.json.waypoint.branch, "HEAD");
  assert.equal(detached.json.context.branchNow, "HEAD");
});

test("review 2, finding 7: a link to a repo subfolder keeps the shared repo", () => {
  const box = sandbox();
  const site = makeSite(box, "alpha");
  const repo = path.join(box.home, "repos", "mono");
  for (const name of ["plugin", "other"]) fs.mkdirSync(path.join(repo, "packages", name), { recursive: true });
  gitIn(box, repo, "init", "-q", "-b", "main");
  const expected = fs.realpathSync(path.join(repo, ".git"));
  for (const name of ["plugin", "other"]) {
    const link = path.join(site, "wp-content", "plugins", name);
    fs.symlinkSync(path.join(repo, "packages", name), link);
    const set = run(box, "set", "--path=" + site, "--site=alpha", "--environment=web-root", "--inferred-from=flag", "--worktree=" + link);
    assert.equal(set.status, 0, set.stderr);
    assert.equal(set.json.current.kind, "worktree");
    assert.equal(set.json.current.path, fs.realpathSync(repo));
    assert.equal(set.json.current.repo, expected);
    assert.equal(set.json.current.branchNow, "main");
    // Forget it, so the second link isn't given the repo saved by the first.
    const forgotten = run(box, "forget", "--context=" + set.json.current.id);
    assert.equal(forgotten.status, 0, forgotten.stderr);
  }
});

test("review 2, finding 8: forget takes a path relative to the working folder", () => {
  const box = sandbox();
  select(box, "alpha");
  makeSite(box, "beta");
  const sites = path.join(box.home, "sites");
  for (const [cwd, query] of [[box.home, "sites/beta"], [box.home, "./sites/beta"], [sites, "./beta"], [sites, "../sites/beta"]]) {
    const set = run(box, "set", "--path=sites/beta", "--site=beta", "--environment=web-root", "--inferred-from=flag");
    assert.equal(set.status, 0, set.stderr);
    const forgotten = runIn(box, cwd, "forget", "--context=" + query);
    assert.equal(forgotten.status, 0, query + ": " + forgotten.stderr);
    assert.equal(forgotten.json.forgotten.id, set.json.current.id);
  }
  const byName = runIn(box, sites, "forget", "--context=alpha");
  assert.equal(byName.status, 0, byName.stderr);
  assert.equal(byName.json.forgotten.site, "alpha");
});

test("review 2, finding 9: save with an empty --context fails instead of using the current context", () => {
  const box = sandbox();
  const id = select(box, "alpha");
  const before = fs.readFileSync(box.file, "utf8");
  const empty = run(box, "save", "--context=", "--note=x");
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /--context needs a context id/);
  assert.equal(fs.readFileSync(box.file, "utf8"), before);
  const plain = run(box, "save", "--note=x");
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(plain.json.waypoint.context, id);
});

test("review 2, finding 2: a waypoint keeps the site it was saved under", () => {
  const box = sandbox();
  const a = makeSite(box, "alpha");
  const b = makeSite(box, "beta");
  const { repo, link } = linkedRepo(box, a, "my-plugin");
  const linkB = path.join(b, "wp-content", "plugins", "my-plugin");
  fs.symlinkSync(repo, linkB);
  const setA = run(box, "set", "--path=" + a, "--site=alpha", "--environment=web-root", "--inferred-from=flag", "--worktree=" + link);
  assert.equal(setA.status, 0, setA.stderr);
  const setB = run(box, "set", "--path=" + b, "--site=beta", "--environment=web-root", "--inferred-from=flag", "--worktree=" + linkB);
  assert.equal(setB.status, 0, setB.stderr);
  const id = setA.json.current.id;
  assert.equal(setB.json.current.id, id);
  const latest = () => run(box, "list").json.contexts.find((c) => c.id === id).latestWaypoint;

  const onA = run(box, "save", "--context=" + id, "--site=alpha", "--site-path=" + a, "--note=on A");
  assert.equal(onA.status, 0, onA.stderr);
  assert.equal(onA.json.waypoint.site, "alpha");
  assert.equal(onA.json.waypoint.sitePath, setA.json.current.sitePath);
  assert.equal(latest().site, "alpha");
  assert.equal(latest().sitePath, setA.json.current.sitePath);
  assert.equal(latest().siteAvailable, true);

  const onB = run(box, "save", "--context=" + id, "--site=beta", "--site-path=" + b, "--note=on B");
  assert.equal(onB.status, 0, onB.stderr);
  assert.equal(latest().site, "beta");
  assert.equal(latest().sitePath, setB.json.current.sitePath);

  const again = run(box, "set", "--path=" + a, "--site=alpha", "--environment=web-root", "--inferred-from=flag", "--worktree=" + link);
  assert.equal(again.status, 0, again.stderr);
  const plain = run(box, "save", "--context=" + id, "--note=plain");
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(plain.json.waypoint.site, "alpha");
  assert.equal(plain.json.waypoint.sitePath, setA.json.current.sitePath);

  for (const option of ["--site=alpha", "--site-path=" + a]) {
    const half = run(box, "save", "--context=" + id, option, "--note=half");
    assert.equal(half.status, 1);
    assert.match(half.stderr, /--site and --site-path/);
  }

  // A waypoint saved before these fields shows its context's site.
  const state = JSON.parse(fs.readFileSync(box.file, "utf8"));
  const last = state.waypoints.at(-1);
  delete last.site;
  delete last.sitePath;
  fs.writeFileSync(box.file, JSON.stringify(state));
  assert.equal(latest().site, "alpha");
  assert.equal(latest().sitePath, setA.json.current.sitePath);

  fs.rmSync(b, { recursive: true, force: true });
  const onGone = run(box, "save", "--context=" + id, "--site=beta", "--site-path=" + b, "--note=gone");
  assert.equal(onGone.status, 0, onGone.stderr);
  assert.equal(onGone.json.waypoint.sitePath, b);
  assert.equal(latest().siteAvailable, false);
  const listed = run(box, "list").json.contexts.find((c) => c.id === id);
  assert.equal(listed.available, true);
});

test("review 3: a save's history entry names the waypoint's site", () => {
  const box = sandbox();
  const a = makeSite(box, "alpha");
  const b = makeSite(box, "beta");
  const { repo, link } = linkedRepo(box, a, "my-plugin");
  const linkB = path.join(b, "wp-content", "plugins", "my-plugin");
  fs.symlinkSync(repo, linkB);
  const setA = run(box, "set", "--path=" + a, "--site=alpha", "--environment=web-root", "--inferred-from=flag", "--worktree=" + link);
  assert.equal(setA.status, 0, setA.stderr);
  const setB = run(box, "set", "--path=" + b, "--site=beta", "--environment=web-root", "--inferred-from=flag", "--worktree=" + linkB);
  assert.equal(setB.status, 0, setB.stderr);
  const id = setA.json.current.id;
  const onA = run(box, "save", "--context=" + id, "--site=alpha", "--site-path=" + a, "--note=on A");
  assert.equal(onA.status, 0, onA.stderr);
  const last = JSON.parse(fs.readFileSync(box.file, "utf8")).history.at(-1);
  assert.equal(last.action, "save");
  assert.equal(last.name, "my-plugin on alpha");
});

test("review 3: a shared worktree stays selectable when its last site is deleted", () => {
  const box = sandbox();
  const a = makeSite(box, "alpha");
  const b = makeSite(box, "beta");
  const { repo, link } = linkedRepo(box, a, "my-plugin");
  const linkB = path.join(b, "wp-content", "plugins", "my-plugin");
  fs.symlinkSync(repo, linkB);
  const setA = run(box, "set", "--path=" + a, "--site=alpha", "--environment=web-root", "--inferred-from=flag", "--worktree=" + link);
  assert.equal(setA.status, 0, setA.stderr);
  const setB = run(box, "set", "--path=" + b, "--site=beta", "--environment=web-root", "--inferred-from=flag", "--worktree=" + linkB);
  assert.equal(setB.status, 0, setB.stderr);
  const id = setA.json.current.id;
  const onA = run(box, "save", "--context=" + id, "--site=alpha", "--site-path=" + a, "--note=on A");
  assert.equal(onA.status, 0, onA.stderr);
  const plainId = select(box, "gamma");
  fs.rmSync(b, { recursive: true, force: true });
  const listed = () => run(box, "list").json.contexts;
  const shared = () => listed().find((c) => c.id === id);
  assert.equal(shared().site, "beta");
  assert.equal(shared().available, false);
  assert.equal(shared().selectable, true);
  assert.equal(shared().latestWaypoint.siteAvailable, true);
  const plain = listed().find((c) => c.id === plainId);
  assert.equal(plain.available, true);
  assert.equal(plain.selectable, true);
  fs.rmSync(a, { recursive: true, force: true });
  assert.equal(shared().latestWaypoint.siteAvailable, false);
  assert.equal(shared().selectable, false);
});

test("review 4: a session that only ran show saves on its own context after another session switches", () => {
  const box = sandbox();
  const a = select(box, "alpha");
  const shown = run(box, "show").json.current;
  assert.equal(shown.id, a);
  const b = select(box, "beta");
  const saved = run(box, "save", "--context=" + shown.id, "--site=" + shown.site, "--site-path=" + shown.sitePath, "--note=done in A");
  assert.equal(saved.status, 0, saved.stderr);
  assert.equal(saved.json.waypoint.context, a);
  assert.equal(saved.json.waypoint.site, "alpha");
  assert.equal(saved.json.waypoint.sitePath, shown.sitePath);
  assert.equal(saved.json.context.id, a);
  assert.equal(saved.json.current.id, b);
  const listed = run(box, "list").json.contexts;
  assert.equal(listed.find((c) => c.id === a).waypoints, 1);
  assert.equal(listed.find((c) => c.id === b).waypoints, 0);
});

test("review 4: save takes a worktree context's id, site and site path as show reports them", () => {
  const box = sandbox();
  const site = makeSite(box, "alpha");
  const { link } = linkedRepo(box, site, "my-plugin");
  const set = run(box, "set", "--path=" + site, "--site=alpha", "--environment=web-root", "--inferred-from=flag", "--worktree=" + link);
  assert.equal(set.status, 0, set.stderr);
  const shown = run(box, "show").json.current;
  assert.equal(shown.kind, "worktree");
  const saved = run(box, "save", "--context=" + shown.id, "--site=" + shown.site, "--site-path=" + shown.sitePath, "--note=x");
  assert.equal(saved.status, 0, saved.stderr);
  assert.equal(saved.json.waypoint.context, shown.id);
  assert.equal(saved.json.waypoint.site, shown.site);
  assert.equal(saved.json.waypoint.sitePath, shown.sitePath);
});

// goal reads its JSON on stdin.
function runWithInput(box, input, ...args) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { env: box.env, encoding: "utf8", cwd: box.home, input });
  return { status: result.status, stderr: result.stderr, json: result.status === 0 ? JSON.parse(result.stdout) : null };
}

const GOAL = { text: "Build a pricing table block", requirements: ["Three columns", "A highlighted plan"], doneWhen: "The block renders on the front end", sources: ["user"] };

function saveGoal(box, goal, ...args) {
  const result = runWithInput(box, JSON.stringify(goal), "goal", ...args);
  assert.equal(result.status, 0, result.stderr);
  return result.json;
}

test("goal: stores the goal, and show returns it", () => {
  const box = sandbox();
  const id = select(box, "alpha");
  const saved = saveGoal(box, GOAL);
  assert.equal(saved.context.id, id);
  assert.equal(saved.current.id, id);
  assert.equal(saved.replaced, null);
  const shown = run(box, "show").json;
  const { at, client, ...fields } = shown.current.goal;
  assert.deepEqual(fields, GOAL);
  assert.ok(at);
  // The client depends on the tool running the tests, so only its shape is checked.
  assert.ok(client && "name" in client && "session" in client);
  assert.deepEqual(shown.recent[0].goal, shown.current.goal);
});

test("goal: an 11th requirement or an over-long one is refused, and the file is unchanged", () => {
  const box = sandbox();
  select(box, "alpha");
  saveGoal(box, GOAL);
  const before = fs.readFileSync(box.file, "utf8");
  const eleven = Array.from({ length: 11 }, (_, i) => "Requirement " + (i + 1));
  const cases = [
    [{ ...GOAL, requirements: eleven }, /requirements has 11 items; the limit is 10/],
    [{ ...GOAL, requirements: ["x".repeat(201)] }, /requirements item 1 is 201 characters long; the limit is 200/],
    [{ ...GOAL, text: "x".repeat(301) }, /text is 301 characters long; the limit is 300/],
    [{ requirements: ["No text"] }, /text must be a string/],
    [{ goal: "The old key" }, /unknown fields: goal\. .*The goal's sentence goes in text/],
    [{ ...GOAL, done_when: "misspelled" }, /unknown fields: done_when/],
  ];
  for (const [goal, message] of cases) {
    const result = runWithInput(box, JSON.stringify(goal), "goal");
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.equal(fs.readFileSync(box.file, "utf8"), before);
  }
  const notJson = runWithInput(box, "{text:", "goal");
  assert.equal(notJson.status, 1);
  assert.match(notJson.stderr, /not valid JSON/);
  assert.equal(fs.readFileSync(box.file, "utf8"), before);
});

test("goal: a second goal replaces the first and adds a history entry", () => {
  const box = sandbox();
  select(box, "alpha");
  saveGoal(box, GOAL);
  const second = saveGoal(box, { text: "Add a settings page" });
  assert.equal(second.replaced.text, GOAL.text);
  assert.equal(second.context.goal.text, "Add a settings page");
  assert.deepEqual(second.context.goal.requirements, []);
  assert.equal(second.context.goal.doneWhen, null);
  const actions = run(box, "history").json.history.map((h) => h.action);
  assert.deepEqual(actions.slice(0, 2), ["goal", "goal"]);
});

test("goal: selecting the same site again keeps the goal", () => {
  const box = sandbox();
  select(box, "alpha");
  saveGoal(box, GOAL);
  select(box, "beta");
  select(box, "alpha");
  assert.equal(run(box, "show").json.current.goal.text, GOAL.text);
});

test("goal: forget removes the goal with its context", () => {
  const box = sandbox();
  const id = select(box, "alpha");
  saveGoal(box, GOAL);
  const forgotten = run(box, "forget", "--context=" + id);
  assert.equal(forgotten.status, 0, forgotten.stderr);
  assert.equal(forgotten.json.forgotten.goal.text, GOAL.text);
  const saved = JSON.parse(fs.readFileSync(box.file, "utf8"));
  assert.equal(saved.contexts.length, 0);
  assert.ok(!fs.readFileSync(box.file, "utf8").includes("pricing table"));
});

test("goal: a file with no goal still reads, and a broken goal is set aside without losing its context", () => {
  const box = sandbox();
  const site = makeSite(box, "alpha");
  const context = { id: "s-0000000001", kind: "site", path: site, site: "alpha", sitePath: site, environment: "web-root", inferredFrom: "flag", sites: [site], lastUsedAt: "2026-12-01T00:00:00.000Z", uses: 1 };
  fs.mkdirSync(path.dirname(box.file), { mode: 0o700 });
  const write = (contexts) => fs.writeFileSync(box.file, JSON.stringify({ version: 1, current: null, contexts, history: [], waypoints: [] }));

  write([context]);
  const plain = run(box, "show");
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(plain.json.recent.length, 1);
  assert.equal(plain.json.recent[0].goal, null);
  assert.deepEqual(plain.json.notes, ["No context is current."]);

  write([{ ...context, goal: { text: "", requirements: "not a list" } }]);
  const broken = run(box, "show");
  assert.equal(broken.status, 0, broken.stderr);
  assert.equal(broken.json.recent.length, 1);
  assert.equal(broken.json.recent[0].goal, null);
  assert.match(broken.json.notes.join(" "), /Ignored 1 saved goal/);
});

test("goal: an unknown --context fails and changes nothing", () => {
  const box = sandbox();
  select(box, "alpha");
  const before = fs.readFileSync(box.file, "utf8");
  const result = runWithInput(box, JSON.stringify(GOAL), "goal", "--context=s-0000000000");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /No saved context has the id/);
  assert.equal(fs.readFileSync(box.file, "utf8"), before);
});

test("goal: --context puts the goal on that context, not the current one", () => {
  const box = sandbox();
  const a = select(box, "alpha");
  const b = select(box, "beta");
  const saved = saveGoal(box, GOAL, "--context=" + a);
  assert.equal(saved.context.id, a);
  assert.equal(saved.current.id, b);
  const listed = run(box, "list").json;
  assert.equal(listed.current, b);
  assert.equal(listed.contexts.find((c) => c.id === a).goal.text, GOAL.text);
  assert.equal(listed.contexts.find((c) => c.id === b).goal, null);
});

test("goal: --remove=yes removes the goal and records it", () => {
  const box = sandbox();
  const id = select(box, "alpha");
  saveGoal(box, GOAL);
  const removed = run(box, "goal", "--remove=yes", "--context=" + id);
  assert.equal(removed.status, 0, removed.stderr);
  assert.equal(removed.json.removed.text, GOAL.text);
  assert.equal(run(box, "show").json.current.goal, null);
  assert.equal(run(box, "history").json.history[0].action, "goal-remove");
  const again = run(box, "goal", "--remove=yes");
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.json.notes.join(" "), /has no goal/);
  const wrong = run(box, "goal", "--remove=no");
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /--remove=yes/);
});

test("format: a context field this version doesn't know is kept through a goal and its removal", () => {
  const box = sandbox();
  const id = select(box, "alpha");
  const future = { kept: ["as", "is"], n: 1 };
  const state = JSON.parse(fs.readFileSync(box.file, "utf8"));
  state.contexts[0].futureField = future;
  fs.writeFileSync(box.file, JSON.stringify(state));
  const saved = () => JSON.parse(fs.readFileSync(box.file, "utf8")).contexts.find((c) => c.id === id);
  saveGoal(box, GOAL, "--context=" + id);
  assert.deepEqual(saved().futureField, future);
  assert.equal(saved().goal.text, GOAL.text);
  const removed = run(box, "goal", "--remove=yes", "--context=" + id);
  assert.equal(removed.status, 0, removed.stderr);
  assert.deepEqual(saved().futureField, future);
});

test("goal: an empty --context fails instead of using the current context, also with --remove=yes", () => {
  const box = sandbox();
  select(box, "alpha");
  saveGoal(box, GOAL);
  const before = fs.readFileSync(box.file, "utf8");
  const empty = runWithInput(box, JSON.stringify({ text: "Another goal" }), "goal", "--context=");
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /--context needs a context id/);
  const remove = run(box, "goal", "--remove=yes", "--context=");
  assert.equal(remove.status, 1);
  assert.match(remove.stderr, /--context needs a context id/);
  assert.equal(fs.readFileSync(box.file, "utf8"), before);
  // Without --context, the current context is used, as with save.
  const plain = saveGoal(box, { text: "Another goal" });
  assert.equal(plain.context.goal.text, "Another goal");
});

test("goal: reads stdin from a pipe whose writer is slow", () => {
  const box = sandbox();
  const id = select(box, "alpha");
  // The writer waits a second, so the pipe is still empty when the script starts to read.
  const command = '{ sleep 1; printf "%s" "$0"; } | "$1" "$2" goal';
  const result = spawnSync("sh", ["-c", command, JSON.stringify(GOAL), process.execPath, SCRIPT], { env: box.env, encoding: "utf8", cwd: box.home });
  assert.equal(result.status, 0, result.stderr);
  const json = JSON.parse(result.stdout);
  assert.equal(json.context.id, id);
  assert.equal(json.context.goal.text, GOAL.text);
});

// Every process the script asks about is the given pid's child, and that pid is claude.
const claudeAt = (pid) => 'if [ "$4" = "' + pid + '" ]; then echo "1 claude"; else echo "' + pid + ' sh"; fi';

// A process that runs in a folder, standing in for the claude process a session was started from.
function processIn(folder) {
  return spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { cwd: folder, stdio: "ignore" });
}

// The script reads a process's folder for real: from /proc on Linux, or with lsof elsewhere.
function folderLookupSkip() {
  if (process.platform === "linux") return fs.existsSync("/proc/self/cwd") ? false : "/proc is not mounted";
  const result = spawnSync("lsof", ["-a", "-p", String(process.pid), "-d", "cwd", "-Fn"], { encoding: "utf8" });
  return result.status === 0 && /^n\//m.test(result.stdout) ? false : "lsof can't read a process's folder here";
}

// Changes the first saved waypoint in the file, as an older version or a hand edit could have left it.
function changeWaypoint(box, change) {
  const state = JSON.parse(fs.readFileSync(box.file, "utf8"));
  change(state.waypoints[0]);
  fs.writeFileSync(box.file, JSON.stringify(state));
}

test("client: --client names the tool when no process is found, so the waypoint gets a resume command", () => {
  const box = fakePs(sandbox(), NO_PROCESS);
  const id = select(box, "alpha");
  // A session id alone has no tool to resume it with.
  const unnamed = run(box, "save", "--context=" + id, "--note=x", "--session=abc");
  assert.equal(unnamed.status, 0, unnamed.stderr);
  assert.deepEqual(unnamed.json.client, { name: null, session: "abc" });
  assert.equal(unnamed.json.context.latestWaypoint.resume, null);
  const named = run(box, "save", "--context=" + id, "--note=y", "--session=abc", "--client=codex");
  assert.equal(named.status, 0, named.stderr);
  assert.deepEqual(named.json.client, { name: "codex", session: "abc" });
  assert.deepEqual(named.json.waypoint.client, { name: "codex", session: "abc" });
  const resume = "cd '" + box.home + "' && codex resume 'abc'";
  assert.equal(named.json.context.latestWaypoint.resume, resume);
  assert.equal(run(box, "show").json.current.latestWaypoint.resume, resume);
});

test("client: --client comes before the session variables, and takes its session id from its own", () => {
  const box = fakePs(sandbox(), NO_PROCESS);
  box.env = { ...box.env, CODEX_THREAD_ID: "codex-1", CLAUDE_CODE_SESSION_ID: "claude-1" };
  assert.deepEqual(run(box, "show").json.client, { name: "codex", session: "codex-1" });
  assert.deepEqual(run(box, "show", "--client=claude-code").json.client, { name: "claude-code", session: "claude-1" });
  assert.deepEqual(run(box, "show", "--client=claude-code", "--session=abc").json.client, { name: "claude-code", session: "abc" });
});

test("client: a tool process found above the script wins over --client", () => {
  const box = fakePs(sandbox(), 'echo "1 claude"');
  const shown = run(box, "show", "--client=codex", "--session=abc");
  assert.equal(shown.status, 0, shown.stderr);
  assert.deepEqual(shown.json.client, { name: "claude-code", session: "abc" });
  assert.ok(shown.json.notes.includes("--client gives codex, but the process running this script is claude-code, so claude-code is used."), shown.json.notes.join("\n"));
  const same = run(box, "show", "--client=claude-code");
  assert.ok(!same.json.notes.some((note) => note.startsWith("--client")), same.json.notes.join("\n"));
});

test("client: only the program is the tool, not a file named claude or codex among its arguments", () => {
  const cases = [
    ["vim /Users/x/notes/codex", null],
    ["code /Users/x/claude", null],
    ["less claude", null],
    ["node /Users/x/notes/codex.js", null],
    ["node /Users/x/claude-notes/cli.js", null],
    ["claude --resume", "claude-code"],
    ["/Users/x/.local/bin/claude", "claude-code"],
    ["/Users/x/.codex/packages/standalone/current/bin/codex exec", "codex"],
    ["node /usr/local/bin/codex", "codex"],
    ["/usr/local/bin/node /usr/local/lib/node_modules/@openai/codex/bin/codex.js", "codex"],
    ["node /usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js --resume", "claude-code"],
    ["bun /Users/x/.bun/bin/claude", "claude-code"],
  ];
  for (const [commandLine, name] of cases) {
    const box = fakePs(sandbox(), 'echo "1 ' + commandLine + '"');
    const shown = run(box, "show");
    assert.equal(shown.status, 0, shown.stderr);
    assert.equal(shown.json.client.name, name, commandLine);
  }
  // An editor between the script and the tool is passed over, and the tool above it is found.
  const box = fakePs(sandbox(), 'if [ "$4" = 100 ]; then echo "1 claude"; else echo "100 vim /Users/x/notes/codex"; fi');
  assert.equal(run(box, "show").json.client.name, "claude-code");
});

test("client: an unknown --client, or a --launch-dir that is empty or not a folder, is refused and changes nothing", () => {
  const box = fakePs(sandbox(), NO_PROCESS);
  const site = makeSite(box, "alpha");
  const first = run(box, "set", "--path=" + site, "--site=alpha", "--environment=web-root", "--inferred-from=flag", "--client=nonsense");
  assert.equal(first.status, 1);
  assert.match(first.stderr, /Unknown --client value "nonsense"\. Use one of: claude-code, codex\./);
  assert.ok(!fs.existsSync(box.file));
  const id = select(box, "alpha");
  const before = fs.readFileSync(box.file, "utf8");
  const file = path.join(box.home, "a-file");
  fs.writeFileSync(file, "");
  const cases = [
    ["--client=nonsense", /Use one of: claude-code, codex\./],
    ["--client=", /Use one of/],
    ["--launch-dir=", /Missing a value for --launch-dir/],
    ["--launch-dir=gone/folder", /^wp_context: --launch-dir is not an existing folder: gone\/folder\n$/],
    ["--launch-dir=~/gone", /--launch-dir is not an existing folder: ~\/gone/],
    ["--launch-dir=" + file, /--launch-dir is not an existing folder: /],
  ];
  for (const [option, message] of cases) {
    const saved = run(box, "save", "--context=" + id, "--note=x", option);
    assert.equal(saved.status, 1, option);
    assert.match(saved.stderr, message);
    assert.equal(fs.readFileSync(box.file, "utf8"), before);
  }
  // Also when a tool process is found, whose folder would win.
  fakePs(box, 'echo "1 claude"');
  const detected = run(box, "save", "--context=" + id, "--note=x", "--launch-dir=gone/folder");
  assert.equal(detected.status, 1);
  assert.match(detected.stderr, /--launch-dir is not an existing folder/);
  assert.equal(fs.readFileSync(box.file, "utf8"), before);
});

test("launch folder: save reads it from the tool's process, not the folder save runs in", { skip: folderLookupSkip() }, () => {
  const box = sandbox();
  const launch = path.join(box.home, "launch");
  const elsewhere = path.join(box.home, "elsewhere");
  for (const folder of [launch, elsewhere]) fs.mkdirSync(folder);
  const tool = processIn(launch);
  try {
    fakePs(box, claudeAt(tool.pid));
    const id = select(box, "alpha");
    // Reported before a save needs it.
    assert.equal(runIn(box, elsewhere, "show").json.launchDir, launch);
    const saved = runIn(box, elsewhere, "save", "--context=" + id, "--note=x", "--session=abc");
    assert.equal(saved.status, 0, saved.stderr);
    assert.deepEqual(saved.json.client, { name: "claude-code", session: "abc" });
    assert.equal(saved.json.launchDir, launch);
    assert.deepEqual(saved.json.notes, []);
    assert.equal(saved.json.waypoint.launchDir, launch);
    assert.equal(saved.json.waypoint.cwd, elsewhere);
    assert.equal(saved.json.context.latestWaypoint.resume, "cd '" + launch + "' && claude --resume 'abc'");
    // The folder read from the process wins over --launch-dir, and a note names both.
    const given = runIn(box, elsewhere, "save", "--context=" + id, "--note=y", "--session=abc", "--launch-dir=" + elsewhere);
    assert.equal(given.status, 0, given.stderr);
    assert.equal(given.json.launchDir, launch);
    assert.equal(given.json.waypoint.launchDir, launch);
    assert.deepEqual(given.json.notes, ["--launch-dir gives " + elsewhere + ", but the claude-code process running this script started in " + launch + ", so that folder is used."]);
    const same = runIn(box, elsewhere, "show", "--launch-dir=" + launch);
    assert.ok(!same.json.notes.some((note) => note.startsWith("--launch-dir")), same.json.notes.join("\n"));
  } finally {
    tool.kill();
  }
});

test("launch folder: a codex process's folder isn't read, so --launch-dir gives it", () => {
  // The fake codex is the test's own process, whose folder could be read.
  const box = fakePs(sandbox(), 'echo "1 codex"');
  const launch = path.join(box.home, "launch");
  fs.mkdirSync(launch);
  const shown = run(box, "show");
  assert.equal(shown.status, 0, shown.stderr);
  assert.equal(shown.json.client.name, "codex");
  assert.equal(shown.json.launchDir, null);
  const given = run(box, "show", "--launch-dir=" + launch);
  assert.equal(given.json.launchDir, launch);
  assert.ok(!given.json.notes.some((note) => note.startsWith("--launch-dir")), given.json.notes.join("\n"));
});

test("launch folder: --launch-dir is kept when no process is found or its folder can't be read", () => {
  const box = fakePs(sandbox(), NO_PROCESS);
  const id = select(box, "alpha");
  const launch = path.join(box.home, "launch");
  fs.mkdirSync(launch);
  fs.symlinkSync(launch, path.join(box.home, "link"));
  const save = (...args) => {
    const result = run(box, "save", "--context=" + id, "--note=x", "--session=abc", ...args);
    assert.equal(result.status, 0, result.stderr);
    return result.json;
  };
  // Without a process or --launch-dir, the folder isn't known.
  assert.equal(save("--client=claude-code").waypoint.launchDir, null);
  // ~ is expanded and links are resolved, as for the other folders.
  const linked = save("--client=claude-code", "--launch-dir=~/link");
  assert.equal(linked.waypoint.launchDir, launch);
  assert.equal(linked.waypoint.cwd, box.home);
  assert.equal(linked.context.latestWaypoint.resume, "cd '" + launch + "' && claude --resume 'abc'");
  // A relative folder is resolved from the folder save ran in.
  assert.equal(save("--client=claude-code", "--launch-dir=launch").waypoint.launchDir, launch);
  // A tool process whose folder can't be read, because it has exited.
  fakePs(box, claudeAt(spawnSync(process.execPath, ["-e", ""]).pid));
  const unread = save("--launch-dir=~/link");
  assert.equal(unread.client.name, "claude-code");
  assert.equal(unread.waypoint.launchDir, launch);
});

test("launch folder: a waypoint without one still resumes from its cwd", () => {
  const box = fakePs(sandbox(), NO_PROCESS);
  const id = select(box, "alpha");
  fs.mkdirSync(path.join(box.home, "launch"));
  const saved = run(box, "save", "--context=" + id, "--note=x", "--client=claude-code", "--session=abc", "--launch-dir=" + path.join(box.home, "launch"));
  assert.equal(saved.status, 0, saved.stderr);
  const fromCwd = "cd '" + box.home + "' && claude --resume 'abc'";
  // Saved before launchDir was recorded, or with a value that isn't a folder.
  for (const change of [(w) => delete w.launchDir, (w) => { w.launchDir = ""; }, (w) => { w.launchDir = 42; }]) {
    changeWaypoint(box, change);
    assert.equal(run(box, "show").json.current.latestWaypoint.resume, fromCwd);
  }
});

test("launch folder: every command but history reports it, as --launch-dir gives it or as null", () => {
  const box = fakePs(sandbox(), NO_PROCESS);
  const site = makeSite(box, "alpha");
  const launch = path.join(box.home, "launch");
  fs.mkdirSync(launch);
  const commands = [
    ["set", "--path=" + site, "--site=alpha", "--environment=web-root", "--inferred-from=flag"],
    ["show"], ["list"], ["save", "--note=x"], ["goal"], ["clear"],
    // forget removes the context, so the next round starts again with set.
    ["forget", "--context=alpha"],
  ];
  for (const [given, expected] of [[[], null], [["--launch-dir=" + launch], launch]]) {
    for (const args of commands) {
      const result = args[0] === "goal" ? runWithInput(box, JSON.stringify(GOAL), ...args, ...given) : run(box, ...args, ...given);
      assert.equal(result.status, 0, args[0] + ": " + result.stderr);
      assert.equal(result.json.launchDir, expected, args[0]);
    }
  }
  const history = run(box, "history");
  assert.equal(history.status, 0, history.stderr);
  assert.ok(!("launchDir" in history.json));
  assert.equal(run(box, "history", "--launch-dir=" + launch).status, 1);
});

test("launch folder: with a session variable but no process, as on Windows, save says it isn't known", () => {
  const box = fakePs(sandbox(), NO_PROCESS);
  box.env = { ...box.env, CLAUDE_CODE_SESSION_ID: "abc" };
  const launch = path.join(box.home, "launch");
  const elsewhere = path.join(box.home, "elsewhere");
  for (const folder of [launch, elsewhere]) fs.mkdirSync(folder);
  const id = select(box, "alpha");
  // The client is named from the variable, so only launchDir shows what is missing.
  const shown = run(box, "show");
  assert.deepEqual(shown.json.client, { name: "claude-code", session: "abc" });
  assert.equal(shown.json.launchDir, null);
  const unknown = runIn(box, elsewhere, "save", "--context=" + id, "--note=x");
  assert.equal(unknown.status, 0, unknown.stderr);
  assert.equal(unknown.json.launchDir, null);
  assert.equal(unknown.json.waypoint.launchDir, null);
  assert.deepEqual(unknown.json.notes, [
    "The folder this session started in isn't known, so a resume command for this waypoint starts in the folder save ran in, "
    + elsewhere + ". Pass --launch-dir=<folder> to set the folder the session started in.",
  ]);
  assert.equal(unknown.json.context.latestWaypoint.resume, "cd '" + elsewhere + "' && claude --resume 'abc'");
  const known = runIn(box, elsewhere, "save", "--context=" + id, "--note=y", "--launch-dir=" + launch);
  assert.equal(known.status, 0, known.stderr);
  assert.equal(known.json.launchDir, launch);
  assert.equal(known.json.waypoint.launchDir, launch);
  assert.deepEqual(known.json.notes, []);
  assert.equal(known.json.context.latestWaypoint.resume, "cd '" + launch + "' && claude --resume 'abc'");
});

test("resume: a session id that starts with - or holds a character that doesn't print, or a folder with one, gives no command", () => {
  const box = fakePs(sandbox(), NO_PROCESS);
  const id = select(box, "alpha");
  const saved = run(box, "save", "--context=" + id, "--note=x");
  assert.equal(saved.status, 0, saved.stderr);
  const cases = [
    [{ name: "claude-code", session: "-p" }, "/tmp/site", null],
    [{ name: "codex", session: "--help" }, "/tmp/site", null],
    [{ name: "claude-code", session: "abc\ndef" }, "/tmp/site", null],
    [{ name: "claude-code", session: "abc\u001b[2Jdef" }, "/tmp/site", null],
    [{ name: "claude-code", session: "abc\u009bdef" }, "/tmp/site", null],
    [{ name: "claude-code", session: "abc\u202edef" }, "/tmp/site", null],
    [{ name: "claude-code", session: "abc\u200bdef" }, "/tmp/site", null],
    [{ name: "claude-code", session: "abc\u2028def" }, "/tmp/site", null],
    [{ name: "claude-code", session: "abc" }, "/tmp/a\nb", null],
    [{ name: "claude-code", session: "abc" }, "/tmp/a\rb", null],
    [{ name: "claude-code", session: "abc" }, "/tmp/a\u007fb", null],
    [{ name: "claude-code", session: "abc" }, "/tmp/a\u202eb", null],
    [{ name: "claude-code", session: "abc" }, "/tmp/a\u200bb", null],
    [{ name: "claude-code", session: "abc" }, "/tmp/a\u2028b", null],
    [{ name: "claude-code", session: "abc" }, "/tmp/a\u2029b", null],
    [{ name: "claude-code", session: "abc" }, "-P", null],
    [{ name: "claude-code", session: "abc" }, "site", null],
    [{ name: "claude-code", session: "a-b" }, "/tmp/site", "cd '/tmp/site' && claude --resume 'a-b'"],
  ];
  for (const [client, launchDir, resume] of cases) {
    changeWaypoint(box, (w) => Object.assign(w, { client, launchDir }));
    assert.equal(run(box, "show").json.current.latestWaypoint.resume, resume, JSON.stringify([client, launchDir]));
  }
  // A control character in the cwd counts too, when there is no launch folder.
  changeWaypoint(box, (w) => Object.assign(w, { client: { name: "claude-code", session: "abc" }, launchDir: null, cwd: "/tmp/a\tb" }));
  assert.equal(run(box, "show").json.current.latestWaypoint.resume, null);
});

// The shells a user may paste the resume command into, among those installed.
const SHELLS = ["sh", "bash", "zsh"].filter((shell) => spawnSync(shell, ["-c", "true"]).status === 0);

test("resume: the command passes the folder and session id unchanged in " + SHELLS.join(", "), () => {
  const box = fakePs(sandbox(), NO_PROCESS);
  const id = select(box, "alpha");
  const saved = run(box, "save", "--context=" + id, "--note=x");
  assert.equal(saved.status, 0, saved.stderr);
  // cd and the tools are replaced by functions that print their arguments, so nothing is run.
  const fakes = "say() { printf '%s' \"$1\"; shift; for a in \"$@\"; do printf ' [%s]' \"$a\"; done; printf '\\n'; }; "
    + "cd() { say cd \"$@\"; }; claude() { say claude \"$@\"; }; codex() { say codex \"$@\"; }; ";
  const folder = "/tmp/O'Brien's site $(touch made-by-substitution) `touch made-by-backticks` \\ \"x\" * ~";
  const cases = [
    [{ name: "claude-code", session: "it's $HOME" }, "claude [--resume] [it's $HOME]"],
    [{ name: "codex", session: "a b; touch made-by-semicolon" }, "codex [resume] [a b; touch made-by-semicolon]"],
  ];
  for (const [client, toolLine] of cases) {
    changeWaypoint(box, (w) => Object.assign(w, { client, launchDir: folder }));
    const resume = run(box, "show").json.current.latestWaypoint.resume;
    for (const shell of SHELLS) {
      // zsh -f and a bare environment keep the user's startup files out.
      const args = shell === "zsh" ? ["-f", "-c", fakes + resume] : ["-c", fakes + resume];
      const result = spawnSync(shell, args, { cwd: box.home, env: { PATH: process.env.PATH, HOME: box.home }, encoding: "utf8" });
      assert.equal(result.status, 0, shell + ": " + result.stderr);
      assert.equal(result.stdout, "cd [" + folder + "]\n" + toolLine + "\n", shell);
    }
  }
  assert.deepEqual(fs.readdirSync(box.home).filter((name) => name.startsWith("made-by")), []);
});
