import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const TOOL_VERSION = "0.1.0";
const STATE_VERSION = 1;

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

const SET_OPTIONS = ["path", "site", "environment", "inferred-from"];

const HELP = `Usage: node wp_context.mjs <command>

Remembers which WordPress site to work on.

Commands:
  show    Print the saved selection, or null when there is none.
  set     Save a selection. All four options are required:
            --path=<folder>          the site's root folder, which must exist
            --site=<name>            the site's name
            --environment=<value>    ${ENVIRONMENTS.join(", ")}
            --inferred-from=<value>  ${INFERRED_FROM.join(" or ")}
  clear   Forget the saved selection.

The selection is stored in ~/.wp-agent-skills/context.json, or in the file named by WP_CONTEXT_FILE.
`;

function existsDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function getStateFile() {
  if (process.env.WP_CONTEXT_FILE) return path.resolve(process.env.WP_CONTEXT_FILE);
  return path.join(os.homedir(), ".wp-agent-skills", "context.json");
}

// Returns {} when nothing has been stored yet. Throws when the file holds something this script can't read.
function readState(file) {
  let contents;
  try {
    contents = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return {};
    throw new Error(`Could not read ${file}: ${err.message}`);
  }
  if (contents.trim() === "") return {};

  let state;
  try {
    state = JSON.parse(contents);
  } catch {
    throw new Error(`${file} is not valid JSON.`);
  }
  if (state === null || typeof state !== "object" || Array.isArray(state)) {
    throw new Error(`${file} does not hold a JSON object.`);
  }
  if (state.version !== undefined && state.version !== STATE_VERSION) {
    throw new Error(`${file} has version ${JSON.stringify(state.version)}; this script supports version ${STATE_VERSION}.`);
  }
  return state;
}

// Keeps any other top-level keys. Refuses to replace a file that can't be read.
function saveCurrent(file, current) {
  let state;
  try {
    state = readState(file);
  } catch (err) {
    throw new Error(`${err.message} It was left unchanged; fix or move it, then try again.`);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ ...state, version: STATE_VERSION, current }, null, 2)}\n`);
}

function isSelection(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof value.site === "string" &&
    typeof value.path === "string" &&
    path.isAbsolute(value.path) &&
    ENVIRONMENTS.includes(value.environment) &&
    INFERRED_FROM.includes(value.inferredFrom)
  );
}

function parseSetOptions(args) {
  const options = {};
  for (const arg of args) {
    const match = arg.match(/^--([^=]+)=(.*)$/s);
    if (!match || !SET_OPTIONS.includes(match[1])) {
      throw new Error(`Unexpected argument "${arg}". Use ${SET_OPTIONS.map((name) => `--${name}=<value>`).join(", ")}.`);
    }
    options[match[1]] = match[2].trim();
  }

  const missing = SET_OPTIONS.filter((name) => !options[name]);
  if (missing.length > 0) {
    throw new Error(`Missing a value for ${missing.map((name) => `--${name}`).join(", ")}.`);
  }
  return options;
}

function assertAllowed(name, value, allowed) {
  if (allowed.includes(value)) return;
  throw new Error(`Unknown --${name} value "${value}". Use one of: ${allowed.join(", ")}.`);
}

function show(file) {
  let state;
  try {
    state = readState(file);
  } catch (err) {
    return { current: null, notes: [`${err.message} It was ignored and left unchanged.`] };
  }

  const current = state.current ?? null;
  if (current === null) return { current: null, notes: ["No site is saved."] };
  if (!isSelection(current)) {
    return { current: null, notes: ["The saved selection is incomplete or has unknown values, so it was ignored."] };
  }
  if (!existsDir(current.path)) {
    return { current: null, notes: [`The saved folder for "${current.site}" is not available, so it was ignored: ${current.path}`] };
  }
  const { site, path: sitePath, environment, inferredFrom } = current;
  return { current: { site, path: sitePath, environment, inferredFrom }, notes: [] };
}

function set(file, args) {
  const options = parseSetOptions(args);
  assertAllowed("environment", options.environment, ENVIRONMENTS);
  assertAllowed("inferred-from", options["inferred-from"], INFERRED_FROM);

  // Shells often leave the ~ in --path=~/folder as it is.
  const folder = options.path.replace(/^~(?=$|[\\/])/, () => os.homedir());
  if (!existsDir(folder)) throw new Error(`--path is not an existing folder: ${options.path}`);

  const current = {
    site: options.site,
    path: fs.realpathSync.native(folder),
    environment: options.environment,
    inferredFrom: options["inferred-from"],
  };
  saveCurrent(file, current);
  return { current, notes: [] };
}

function clear(file) {
  if (!fs.existsSync(file)) return { current: null, notes: ["No site was saved."] };
  saveCurrent(file, null);
  return { current: null, notes: [] };
}

function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "--help" || args.includes("--help")) {
    process.stdout.write(HELP);
    return;
  }

  const commands = { show, set, clear };
  if (!Object.hasOwn(commands, command ?? "")) {
    throw new Error(`${command ? `Unknown command "${command}"` : "Missing a command"}. Use show, set or clear, or --help.`);
  }
  if (command !== "set" && args.length > 0) {
    throw new Error(`${command} takes no options; got "${args[0]}".`);
  }

  const file = getStateFile();
  const { current, notes } = commands[command](file, args);
  const report = {
    tool: { name: "wp_context", version: TOOL_VERSION },
    file,
    current,
    notes,
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

try {
  main();
} catch (err) {
  process.stderr.write(`wp_context: ${err.message}\n`);
  process.exitCode = 1;
}
