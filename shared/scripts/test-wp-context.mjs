// Tests for skills/wp-context/scripts/wp_context.mjs, one case per Copilot finding on PR #12.
// Each case runs the real script with HOME and WP_CONTEXT_FILE in a new temporary folder.
// Run with: node --test shared/scripts/test-wp-context.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
  const box = sandbox();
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
