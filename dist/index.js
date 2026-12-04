"use strict";

// src/utils/python.ts
var PYTHON_WHITESPACE_CLASS = "\\t\\n\\x0b\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
var STRIP_PATTERN = new RegExp(`^[${PYTHON_WHITESPACE_CLASS}]+|[${PYTHON_WHITESPACE_CLASS}]+$`, "g");
function strip(value) {
  return value.replace(STRIP_PATTERN, "");
}
function removePrefix(value, prefix) {
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}
function replaceFirst(value, search, replacement) {
  const index = value.indexOf(search);
  if (index === -1) {
    return value;
  }
  return value.slice(0, index) + replacement + value.slice(index + search.length);
}
function count(value, search) {
  let occurrences = 0;
  let index = value.indexOf(search);
  while (index !== -1) {
    occurrences += 1;
    index = value.indexOf(search, index + search.length);
  }
  return occurrences;
}
function compareStrings(a, b) {
  const aIterator = a[Symbol.iterator]();
  const bIterator = b[Symbol.iterator]();
  for (; ; ) {
    const aNext = aIterator.next();
    const bNext = bIterator.next();
    if (aNext.done === true || bNext.done === true) {
      return (aNext.done === true ? 0 : 1) - (bNext.done === true ? 0 : 1);
    }
    const difference = (aNext.value.codePointAt(0) ?? 0) - (bNext.value.codePointAt(0) ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
}
var DECIMAL_DIGIT = new RegExp("^\\p{Nd}$", "u");
function isDigit(character) {
  return DECIMAL_DIGIT.test(character);
}
function digitValue(character) {
  const codePoint = character.codePointAt(0) ?? 0;
  if (codePoint >= 48 && codePoint <= 57) {
    return BigInt(codePoint - 48);
  }
  let start = codePoint;
  while (start > 0 && isDigit(String.fromCodePoint(start - 1))) {
    start -= 1;
  }
  return BigInt((codePoint - start) % 10);
}
function parseInteger(digits) {
  let value = 0n;
  for (const character of digits) {
    value = value * 10n + digitValue(character);
  }
  return value;
}
function compareIntegers(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// src/models/inputs.ts
var InputTypeError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "InputTypeError";
  }
};
function parseBoolean(name, rawValue) {
  if (rawValue.toLowerCase() === "true") {
    return true;
  }
  if (rawValue.toLowerCase() === "false") {
    return false;
  }
  throw new InputTypeError(
    `Expected boolean input "${name}" to be either "true" or "false", but got "${rawValue}".`
  );
}
function parseOptional(rawValue) {
  return strip(rawValue) === "" || strip(rawValue) === "NONE" ? null : rawValue;
}
function parseInputs(raw) {
  return {
    prefix: raw.prefix,
    suffix: parseOptional(raw.suffix),
    referenceVersionSuffix: parseOptional(raw.reference_version_suffix),
    bumpingSuffix: raw.bumping_suffix,
    onlyBumpSuffix: parseBoolean("only_bump_suffix", raw.only_bump_suffix),
    createTag: parseBoolean("create_tag", raw.create_tag),
    gitUsername: parseOptional(raw.git_username),
    gitEmail: parseOptional(raw.git_email),
    mode: raw.mode
  };
}

// src/models/outputs.ts
function toGithubOutput(outputs) {
  return `version=${outputs.version}
version-name=${outputs.versionName}
previous-version=${outputs.previousVersion}
previous-version-name=${outputs.previousVersionName}
tag-created=${outputs.tagCreated ? "true" : "false"}
`;
}

// src/utils/argument-parser.ts
var ArgumentParserExit = class extends Error {
  exitCode;
  isError;
  constructor(exitCode, message) {
    super(message);
    this.name = "ArgumentParserExit";
    this.exitCode = exitCode;
    this.isError = exitCode !== 0;
  }
};
var NEGATIVE_NUMBER_PATTERN = new RegExp("^-\\p{Nd}+\\n?$|^-\\p{Nd}*\\.\\p{Nd}+\\n?$", "u");
var ArgumentParser = class {
  constructor(program, description, definitions) {
    this.program = program;
    this.description = description;
    this.definitions = definitions;
    for (const definition of definitions) {
      for (const optionString of definition.optionStrings) {
        this.options.set(optionString, definition.option);
      }
    }
  }
  program;
  description;
  definitions;
  options = /* @__PURE__ */ new Map();
  /**
   * Parse the arguments.
   *
   * @throws ArgumentParserExit For `--help` and for arguments that are rejected.
   */
  parse(args) {
    const values = {};
    const flags = /* @__PURE__ */ new Set();
    for (const { option } of this.definitions) {
      if (option.kind === "value") {
        values[option.dest] = option.defaultValue;
      }
    }
    const optionTuples = /* @__PURE__ */ new Map();
    const pattern = [];
    for (const [index, arg] of args.entries()) {
      if (pattern.includes("-")) {
        pattern.push("A");
      } else if (arg === "--") {
        pattern.push("-");
      } else {
        const optionTuple = this.parseOptional(arg);
        if (optionTuple !== null) {
          optionTuples.set(index, optionTuple);
        }
        pattern.push(optionTuple === null ? "A" : "O");
      }
    }
    const extras = [];
    const takeAction = (option, optionString, argumentStrings) => {
      if (option.kind !== "value") {
        if (option.kind === "help") {
          throw new ArgumentParserExit(0, this.formatHelp());
        }
        flags.add(option.dest);
        return;
      }
      const value = argumentStrings[0] ?? "";
      if (option.choices !== void 0 && !option.choices.includes(value)) {
        const choices = option.choices.map((choice) => `'${choice}'`).join(", ");
        this.error(`argument ${optionString}: invalid choice: '${value}' (choose from ${choices})`);
      }
      values[option.dest] = value;
    };
    const consumeOptional = (startIndex2) => {
      const optionTuple = optionTuples.get(startIndex2);
      if (optionTuple === void 0) {
        throw new Error(`No option at index ${startIndex2}`);
      }
      let { option, optionString, separator, explicitArgument } = optionTuple;
      const actions = [];
      let stop;
      for (; ; ) {
        if (option === null) {
          extras.push(args[startIndex2] ?? "");
          return startIndex2 + 1;
        }
        if (explicitArgument !== null) {
          const argumentCount = option.kind === "value" ? 1 : 0;
          if (argumentCount === 0 && optionString[1] !== "-" && explicitArgument !== "") {
            if (separator !== null && separator !== "" || explicitArgument.startsWith("-")) {
              this.error(`argument ${optionString}: ignored explicit argument '${explicitArgument}'`);
            }
            actions.push([option, optionString, []]);
            const [firstCharacter = ""] = explicitArgument;
            const nextOption = this.options.get(`-${firstCharacter}`);
            if (nextOption === void 0) {
              extras.push(`-${explicitArgument}`);
              stop = startIndex2 + 1;
              break;
            }
            option = nextOption;
            optionString = `-${firstCharacter}`;
            explicitArgument = explicitArgument.slice(firstCharacter.length);
            if (explicitArgument === "") {
              separator = null;
              explicitArgument = null;
            } else if (explicitArgument.startsWith("=")) {
              separator = "=";
              explicitArgument = explicitArgument.slice(1);
            } else {
              separator = "";
            }
          } else if (argumentCount === 1) {
            stop = startIndex2 + 1;
            actions.push([option, optionString, [explicitArgument]]);
            break;
          } else {
            this.error(`argument ${optionString}: ignored explicit argument '${explicitArgument}'`);
          }
        } else {
          if (option.kind === "value") {
            if (pattern[startIndex2 + 1] !== "A") {
              this.error(`argument ${optionString}: expected one argument`);
            }
            stop = startIndex2 + 2;
            actions.push([option, optionString, [args[startIndex2 + 1] ?? ""]]);
          } else {
            stop = startIndex2 + 1;
            actions.push([option, optionString, []]);
          }
          break;
        }
      }
      for (const [actionOption, actionOptionString, argumentStrings] of actions) {
        takeAction(actionOption, actionOptionString, argumentStrings);
      }
      return stop;
    };
    const optionIndices = [...optionTuples.keys()];
    const maxOptionIndex = optionIndices.length > 0 ? Math.max(...optionIndices) : -1;
    let startIndex = 0;
    while (startIndex <= maxOptionIndex) {
      const nextOptionIndex = Math.min(...optionIndices.filter((index) => index >= startIndex));
      if (startIndex !== nextOptionIndex) {
        extras.push(...args.slice(startIndex, nextOptionIndex));
        startIndex = nextOptionIndex;
      }
      startIndex = consumeOptional(startIndex);
    }
    extras.push(...args.slice(startIndex));
    if (extras.length > 0) {
      this.error(`unrecognized arguments: ${extras.join(" ")}`);
    }
    return { values, flags };
  }
  /** Decide whether an argument is an option (and which one) or a value (`null`). */
  parseOptional(arg) {
    if (!arg.startsWith("-")) {
      return null;
    }
    const option = this.options.get(arg);
    if (option !== void 0) {
      return { option, optionString: arg, separator: null, explicitArgument: null };
    }
    if (arg.length === 1) {
      return null;
    }
    const separatorIndex = arg.indexOf("=");
    if (separatorIndex !== -1) {
      const optionString = arg.slice(0, separatorIndex);
      const optionBeforeSeparator = this.options.get(optionString);
      if (optionBeforeSeparator !== void 0) {
        return {
          option: optionBeforeSeparator,
          optionString,
          separator: "=",
          explicitArgument: arg.slice(separatorIndex + 1)
        };
      }
    }
    if (arg[1] !== "-") {
      const optionString = arg.slice(0, 2);
      const shortOption = this.options.get(optionString);
      if (shortOption !== void 0) {
        return { option: shortOption, optionString, separator: "", explicitArgument: arg.slice(2) };
      }
    }
    if (NEGATIVE_NUMBER_PATTERN.test(arg) || arg.includes(" ")) {
      return null;
    }
    return { option: null, optionString: arg, separator: null, explicitArgument: null };
  }
  formatUsage() {
    const parts = this.definitions.map(({ optionStrings, option }) => {
      const [optionString = ""] = optionStrings;
      if (option.kind !== "value") {
        return `[${optionString}]`;
      }
      return `[${optionString} ${option.choices !== void 0 ? `{${option.choices.join(",")}}` : option.dest.toUpperCase()}]`;
    });
    return `usage: ${this.program} ${parts.join(" ")}`;
  }
  formatHelp() {
    const lines = this.definitions.map(({ optionStrings, option }) => {
      const metavar = option.kind !== "value" ? "" : ` ${option.choices !== void 0 ? `{${option.choices.join(",")}}` : option.dest.toUpperCase()}`;
      return `  ${optionStrings.map((optionString) => `${optionString}${metavar}`).join(", ")}
        ${option.help}`;
    });
    return `${this.formatUsage()}

${this.description}

options:
${lines.join("\n")}
`;
  }
  error(message) {
    throw new ArgumentParserExit(2, `${this.formatUsage()}
${this.program}: error: ${message}
`);
  }
};

// src/utils/github-output.ts
var import_node_fs = require("node:fs");

// src/utils/logger.ts
var debugEnabled = false;
function setupLogging(debug) {
  debugEnabled = debug;
}
function pad(value, length = 2) {
  return value.toString().padStart(length, "0");
}
function formatTime(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())},${pad(date.getMilliseconds(), 3)}`;
}
function write(level, name, functionName, message) {
  if (level === "DEBUG" && !debugEnabled) {
    return;
  }
  const text = `[${formatTime(/* @__PURE__ */ new Date())}: ${level} | ${name} - ${functionName}()] ${message}`;
  const [firstLine = "", ...otherLines] = text.split("\n");
  const lines = [firstLine, ...otherLines.map((line) => `    ${line}`)];
  process.stdout.write(`${lines.join("\n")}
`);
}
function getLogger(name) {
  return {
    debug: (functionName, message) => {
      write("DEBUG", name, functionName, message);
    },
    info: (functionName, message) => {
      write("INFO", name, functionName, message);
    },
    warning: (functionName, message) => {
      write("WARNING", name, functionName, message);
    },
    error: (functionName, message) => {
      write("ERROR", name, functionName, message);
    }
  };
}

// src/utils/github-output.ts
var logger = getLogger("wemogy.get-release-version-action");
function logGithubOutput() {
  const filePath = process.env.GITHUB_OUTPUT;
  if (filePath === void 0 || filePath === "") {
    logger.warning("log_github_output", "GITHUB_OUTPUT not in environment, skipping GitHub actions output");
    return;
  }
  try {
    const content = (0, import_node_fs.readFileSync)(filePath, "utf8");
    logger.debug("log_github_output", `Content of GITHUB_OUTPUT file "${filePath}":
${content}`);
  } catch (error) {
    logger.warning(
      "log_github_output",
      `An exception was ignored while trying to get contents of GITHUB_OUTPUT file
${String(error)}`
    );
  }
}
function writeGithubOutput(value) {
  const filePath = process.env.GITHUB_OUTPUT;
  if (filePath === void 0 || filePath === "") {
    logger.warning("write_github_output", "GITHUB_OUTPUT not in environment, skipping GitHub actions output");
    return;
  }
  (0, import_node_fs.writeFileSync)(filePath, value, "utf8");
}

// src/utils/git.ts
var import_node_child_process2 = require("node:child_process");
var import_node_fs2 = require("node:fs");
var import_node_path = require("node:path");

// src/utils/commands.ts
var import_node_child_process = require("node:child_process");
var logger2 = getLogger("wemogy.get-release-version-action");
var CalledProcessError = class extends Error {
  returnCode;
  output;
  constructor(command, returnCode, output) {
    super(`Command ${JSON.stringify(command)} returned non-zero exit status ${returnCode ?? "null"}.`);
    this.name = "CalledProcessError";
    this.returnCode = returnCode;
    this.output = output;
  }
};
function formatCommand(command) {
  return command.map((part) => part.includes(" ") || part === "" ? `"${part}"` : part).join(" ");
}
function runCommand(...command) {
  const [file, ...args] = command;
  const process2 = (0, import_node_child_process.spawnSync)(file, args, {
    stdio: ["inherit", "pipe", "pipe"],
    encoding: "utf8",
    maxBuffer: Infinity
  });
  if (process2.error !== void 0) {
    throw process2.error;
  }
  const output = process2.stdout + process2.stderr;
  const outputLog = output.trim() !== "" ? `
${output}` : "";
  if (process2.status !== 0) {
    logger2.error(
      "log_command",
      `Process exited unsuccessful with exit code ${process2.status ?? "null"}:
Command: ${formatCommand(command)}${outputLog}`
    );
    throw new CalledProcessError(command, process2.status, output);
  }
  logger2.debug(
    "log_command",
    `Process exited successful with exit code ${process2.status}:
Command: ${formatCommand(command)}${outputLog}`
  );
  return output;
}

// src/utils/git.ts
var logger3 = getLogger("wemogy.get-release-version-action");
var InvalidGitRepositoryError = class extends Error {
  constructor(path) {
    super(`${path} is no git repository`);
    this.name = "InvalidGitRepositoryError";
  }
};
var NoHeadCommitError = class extends Error {
  constructor() {
    super("HEAD does not point to a commit");
    this.name = "NoHeadCommitError";
  }
};
var GitCommandError = class extends Error {
  constructor(args, status, stderr) {
    super(`git ${args.join(" ")} failed with exit code ${status ?? "null"}:
${stderr}`);
    this.name = "GitCommandError";
  }
};
function isDirectory(path) {
  return (0, import_node_fs2.statSync)(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}
function isFile(path) {
  return (0, import_node_fs2.statSync)(path, { throwIfNoEntry: false })?.isFile() ?? false;
}
function isLink(path) {
  return (0, import_node_fs2.lstatSync)(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
}
function isGitDirectory(path) {
  if (!isDirectory(path)) {
    return false;
  }
  if ((isDirectory((0, import_node_path.join)(path, "objects")) || process.env.GIT_OBJECT_DIRECTORY !== void 0) && isDirectory((0, import_node_path.join)(path, "refs"))) {
    const head = (0, import_node_path.join)(path, "HEAD");
    return isFile(head) || isLink(head) && (0, import_node_fs2.readlinkSync)(head).startsWith("refs");
  }
  return false;
}
function findSubmoduleGitDirectory(path) {
  if (isGitDirectory(path)) {
    return path;
  }
  let content;
  try {
    content = (0, import_node_fs2.readFileSync)(path, "utf8").replace(/\s+$/, "");
  } catch {
    return null;
  }
  if (!content.startsWith("gitdir: ")) {
    return null;
  }
  let target = content.slice("gitdir: ".length);
  if (!(0, import_node_path.isAbsolute)(target)) {
    target = (0, import_node_path.normalize)((0, import_node_path.join)((0, import_node_path.dirname)(path), target));
  }
  return findSubmoduleGitDirectory(target);
}
function findWorktreeGitDirectory(dotGit) {
  if (!isFile(dotGit)) {
    return null;
  }
  for (const line of (0, import_node_fs2.readFileSync)(dotGit, "utf8").split(/\r\n|\r|\n/)) {
    const parts = strip(line).split(": ");
    if (parts.length !== 2) {
      return null;
    }
    if (parts[0] === "gitdir") {
      return parts[1] ?? null;
    }
  }
  return null;
}
function isRepository(path) {
  if (isGitDirectory(path)) {
    return true;
  }
  const dotGit = (0, import_node_path.join)(path, ".git");
  return findSubmoduleGitDirectory(dotGit) !== null || findWorktreeGitDirectory(dotGit) !== null;
}
function runGit(args, input) {
  const process2 = (0, import_node_child_process2.spawnSync)("git", args, {
    input: input ?? "",
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: Infinity
  });
  if (process2.error !== void 0) {
    throw process2.error;
  }
  if (process2.status !== 0) {
    throw new GitCommandError(args, process2.status, process2.stderr.toString("utf8"));
  }
  return process2.stdout;
}
var LINE_FEED = 10;
var PYTHON_BYTES_WHITESPACE = /* @__PURE__ */ new Set([9, 10, 11, 12, 13, 32]);
function stripBytes(value) {
  let start = 0;
  let end = value.length;
  while (start < end && PYTHON_BYTES_WHITESPACE.has(value[start] ?? 0)) {
    start += 1;
  }
  while (end > start && PYTHON_BYTES_WHITESPACE.has(value[end - 1] ?? 0)) {
    end -= 1;
  }
  return value.subarray(start, end);
}
function startsWith(value, prefix) {
  return value.subarray(0, prefix.length).toString("latin1") === prefix;
}
var ACTOR_EPOCH_PATTERN = new RegExp("^[^\\n]+? [^\\n]* (\\p{Nd}+) [+-]\\p{Nd}+[^\\n]*$", "u");
function parseCommit(hexsha, data) {
  let offset = 0;
  const readLine = () => {
    const end = data.indexOf(LINE_FEED, offset);
    const line2 = end === -1 ? data.subarray(offset) : data.subarray(offset, end + 1);
    offset += line2.length;
    return line2;
  };
  readLine();
  let line = readLine();
  while (startsWith(line, "parent")) {
    line = readLine();
  }
  const committerLine = readLine();
  line = readLine();
  while (startsWith(line, "mergetag ")) {
    line = readLine();
    while (startsWith(line, " ")) {
      line = readLine();
    }
  }
  let header = stripBytes(line);
  while (header.length > 0) {
    if (startsWith(header, "gpgsig ")) {
      let isNextHeader = false;
      for (; ; ) {
        const signatureLine = readLine();
        if (signatureLine.length === 0) {
          break;
        }
        if (!startsWith(signatureLine, " ")) {
          header = stripBytes(signatureLine);
          isNextHeader = true;
          break;
        }
      }
      if (isNextHeader) {
        continue;
      }
    }
    header = stripBytes(readLine());
  }
  const epoch = ACTOR_EPOCH_PATTERN.exec(committerLine.toString("utf8").replace(/\n$/, ""))?.[1];
  return {
    hexsha,
    message: data.subarray(offset).toString("utf8"),
    committedDate: epoch === void 0 ? 0n : parseInteger(epoch)
  };
}
function readCommits(names) {
  if (names.length === 0) {
    return [];
  }
  const output = runGit(["cat-file", "--batch"], names.map((name) => `${name}
`).join(""));
  const commits = [];
  let offset = 0;
  for (const name of names) {
    const headerEnd = output.indexOf(LINE_FEED, offset);
    if (headerEnd === -1) {
      throw new Error(`Unexpected output of git cat-file for ${name}`);
    }
    const header = output.subarray(offset, headerEnd).toString("utf8");
    const match = /^([0-9a-f]+) (\S+) (\d+)$/.exec(header);
    offset = headerEnd + 1;
    if (match === null) {
      commits.push(null);
      continue;
    }
    const [, hexsha = "", type, size = "0"] = match;
    const data = output.subarray(offset, offset + Number(size));
    offset += Number(size) + 1;
    commits.push(type === "commit" ? parseCommit(hexsha, data) : null);
  }
  return commits;
}
var Repo = class {
  cachedTags = null;
  /**
   * @throws InvalidGitRepositoryError If the directory itself is no git repository. Its parent directories
   *      are not searched.
   */
  constructor(path) {
    if (!isRepository(path)) {
      throw new InvalidGitRepositoryError(path);
    }
  }
  /**
   * All tags of the repository, ordered by name (by code point), which is the order GitPython lists them in.
   *
   * The tags are read once per run.
   *
   * @throws Error If a tag does not point at a commit (but at a tree or a blob).
   */
  get tags() {
    if (this.cachedTags !== null) {
      return this.cachedTags;
    }
    const refs = runGit(["for-each-ref", "--format=%(refname)", "refs/tags"]).toString("utf8").split("\n").filter((ref) => ref !== "").sort(compareStrings);
    const commits = readCommits(refs.map((ref) => `${ref}^{commit}`));
    this.cachedTags = refs.map((ref, index) => {
      const commit = commits[index];
      if (commit === null || commit === void 0) {
        throw new Error(`Cannot resolve commit as tag ${ref} does not point at a commit`);
      }
      return { name: ref.slice("refs/tags/".length), commit };
    });
    return this.cachedTags;
  }
  /**
   * The hash of the commit on `HEAD`.
   *
   * @throws NoHeadCommitError If `HEAD` has no commit (e.g. in a repository without commits).
   */
  get headCommitHexsha() {
    const process2 = (0, import_node_child_process2.spawnSync)("git", ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], {
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8"
    });
    if (process2.error !== void 0) {
      throw process2.error;
    }
    const hexsha = process2.stdout.trim();
    if (process2.status !== 0 || hexsha === "") {
      throw new NoHeadCommitError();
    }
    return hexsha;
  }
  /** Run `git rev-list` with the given arguments and return the hashes it lists. */
  revList(...args) {
    return runGit(["rev-list", ...args]).toString("utf8").split(/\s+/).filter((hexsha) => hexsha !== "");
  }
  /** Read the commits with the given hashes. */
  commits(hexshas) {
    return readCommits(hexshas).map((commit, index) => {
      if (commit === null) {
        throw new Error(`${hexshas[index] ?? ""} is no commit`);
      }
      return commit;
    });
  }
};
function createGitTag(version, username, email) {
  logger3.info("create_git_tag", `Setting git username and email to ${username} <${email}>`);
  runCommand("git", "config", "user.email", email);
  runCommand("git", "config", "user.name", username);
  logger3.info("create_git_tag", `Creating tag ${version}`);
  runCommand("git", "tag", "--annotate", "--message", `Release ${version}`, version);
  const gitRemote = runCommand("git", "remote", "show");
  if (gitRemote === "") {
    logger3.info("create_git_tag", "No remote found, skipping pushing");
    return;
  }
  runCommand("git", "push", "origin", version);
  logger3.info("create_git_tag", `Pushed tag ${version} to remote`);
}
function getSortedTags(repo) {
  return [...repo.tags].sort(
    (a, b) => a.commit.committedDate < b.commit.committedDate ? 1 : a.commit.committedDate > b.commit.committedDate ? -1 : 0
  );
}

// src/utils/semver.ts
var VERSION_PATTERN = new RegExp(
  "^(?<major>0|[1-9]\\p{Nd}*)\\.(?<minor>0|[1-9]\\p{Nd}*)\\.(?<patch>0|[1-9]\\p{Nd}*)(?:-(?<prerelease>(?:0|[1-9]\\p{Nd}*|\\p{Nd}*[a-zA-Z-][0-9a-zA-Z-]*)(?:\\.(?:0|[1-9]\\p{Nd}*|\\p{Nd}*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\\+(?<build>[0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*))?\\n?$",
  "u"
);
var InvalidVersionError = class extends Error {
  constructor(version) {
    super(`${version} is not valid SemVer string`);
    this.name = "InvalidVersionError";
  }
};
function incrementString(value) {
  const characters = Array.from(value);
  let end = characters.length;
  while (end > 0 && !isDigit(characters[end - 1] ?? "")) {
    end -= 1;
  }
  if (end === 0) {
    return value;
  }
  let start = end;
  while (start > 0 && isDigit(characters[start - 1] ?? "")) {
    start -= 1;
  }
  const next = (parseInteger(characters.slice(start, end).join("")) + 1n).toString();
  return characters.slice(0, Math.max(end - next.length, start)).join("") + next + characters.slice(end).join("");
}
var Version = class _Version {
  major;
  minor;
  patch;
  prerelease;
  build;
  constructor(major, minor = 0n, patch = 0n, prerelease = null, build = null) {
    this.major = major;
    this.minor = minor;
    this.patch = patch;
    this.prerelease = prerelease;
    this.build = build;
  }
  /**
   * Parse a version string.
   *
   * @throws InvalidVersionError If the string is no semantic version.
   */
  static parse(version) {
    const groups = VERSION_PATTERN.exec(version)?.groups;
    if (groups === void 0) {
      throw new InvalidVersionError(version);
    }
    return new _Version(
      parseInteger(groups.major ?? ""),
      parseInteger(groups.minor ?? ""),
      parseInteger(groups.patch ?? ""),
      groups.prerelease ?? null,
      groups.build ?? null
    );
  }
  /** Raise the major part. Minor and patch become zero, prerelease and build are dropped. */
  bumpMajor() {
    return new _Version(this.major + 1n);
  }
  /** Raise the minor part. Patch becomes zero, prerelease and build are dropped. */
  bumpMinor() {
    return new _Version(this.major, this.minor + 1n);
  }
  /** Raise the patch part. Prerelease and build are dropped. */
  bumpPatch() {
    return new _Version(this.major, this.minor, this.patch + 1n);
  }
  /**
   * Raise the prerelease part. The build is dropped.
   *
   * A version without prerelease gets `<token>.1` (or `1` for an empty token). An existing prerelease is kept
   * and its last number is incremented, whatever the token is. An existing prerelease without a number stays
   * as it is, so the result can equal the version it was called on.
   */
  bumpPrerelease(token) {
    let prerelease;
    if (this.prerelease !== null) {
      prerelease = this.prerelease;
    } else if (token === "") {
      prerelease = "0";
    } else {
      prerelease = `${token}.0`;
    }
    return new _Version(this.major, this.minor, this.patch, incrementString(prerelease));
  }
  toString() {
    let version = `${this.major}.${this.minor}.${this.patch}`;
    if (this.prerelease !== null && this.prerelease !== "") {
      version += `-${this.prerelease}`;
    }
    if (this.build !== null && this.build !== "") {
      version += `+${this.build}`;
    }
    return version;
  }
};

// src/algorithms/hash-based.ts
var logger4 = getLogger("wemogy.get-release-version-action.hash-based");
function buildTagName(prefix, hexsha, suffix) {
  return prefix + hexsha.slice(0, 7) + (suffix !== null ? `-${suffix}` : "");
}
function getCurrentVersion(repo, prefix, suffix) {
  for (const tag of getSortedTags(repo)) {
    const tagName = buildTagName(prefix, tag.commit.hexsha, suffix);
    if (tag.name === tagName) {
      logger4.debug("get_current_version", `Found tag ${tag.name} (${tag.commit.hexsha.slice(0, 7)})`);
      return tag.commit.hexsha.slice(0, 7);
    }
  }
  logger4.debug(
    "get_current_version",
    `Found no tags that have the prefix ${prefix} and the suffix ${suffix ?? "None"}`
  );
  return null;
}
function getNextVersion(inputs, repo) {
  const currentVersion = getCurrentVersion(repo, inputs.prefix, inputs.referenceVersionSuffix);
  const nextVersion = repo.headCommitHexsha.slice(0, 7);
  const versionBumped = currentVersion !== nextVersion;
  if (!versionBumped) {
    logger4.info("get_next_version", "No changes detected, version stays the same.");
  } else {
    logger4.info("get_next_version", "Hash based version will be bumped.");
  }
  return [currentVersion, nextVersion, versionBumped];
}

// src/utils/angular-commit-parser.ts
var ALLOWED_TAGS = ["build", "chore", "ci", "docs", "feat", "fix", "perf", "style", "refactor", "test"];
var MINOR_TAGS = ["feat"];
var PATCH_TAGS = ["fix", "perf"];
var MESSAGE_PATTERN = new RegExp(
  `^(?<type>${ALLOWED_TAGS.join("|")})(?:\\((?<scope>[^\\n]+)\\))?(?<break>!)?:[${PYTHON_WHITESPACE_CLASS}]+(?<subject>[^\\n]+)(:?\\n\\n(?<text>[^]+))?`
);
var BREAKING_PATTERN = /^BREAKING[ -]CHANGE:/;
function parseParagraphs(text) {
  return text.replaceAll("\r", "").split("\n\n").map((paragraph) => strip(paragraph.replaceAll("\n", " "))).filter((paragraph) => paragraph !== "");
}
function parseCommitMessage(message) {
  const groups = MESSAGE_PATTERN.exec(message)?.groups;
  if (groups === void 0) {
    return 0 /* NO_RELEASE */;
  }
  const paragraphs = groups.text !== void 0 && groups.text !== "" ? parseParagraphs(groups.text) : [];
  const isBreaking = groups.break !== void 0 || paragraphs.some((paragraph) => BREAKING_PATTERN.test(paragraph));
  const type = groups.type ?? "";
  if (isBreaking) {
    return 3 /* MAJOR */;
  }
  if (MINOR_TAGS.includes(type)) {
    return 2 /* MINOR */;
  }
  if (PATCH_TAGS.includes(type)) {
    return 1 /* PATCH */;
  }
  return 0 /* NO_RELEASE */;
}

// src/algorithms/semantic.ts
var logger5 = getLogger("wemogy.get-release-version-action.semantic");
var VERSION_PATTERN2 = new RegExp("^(\\p{Nd}+)\\.(\\p{Nd}+)\\.(\\p{Nd}+)(?:-([^+]+))?(?:\\+[^\\n]*)?\\n?$", "u");
function getBumpNumber(prerelease, bumpingSuffix) {
  prerelease = prerelease.endsWith("\n") ? prerelease.slice(0, -1) : prerelease;
  const lastDot = prerelease.lastIndexOf(".");
  if (lastDot === -1) {
    return null;
  }
  const head = prerelease.slice(0, lastDot);
  const digits = prerelease.slice(lastDot + 1);
  if (digits === "" || !Array.from(digits).every(isDigit) || !head.endsWith(bumpingSuffix)) {
    return null;
  }
  const before = head.slice(0, head.length - bumpingSuffix.length);
  return before === "" || before.endsWith("-") ? parseInteger(digits) : null;
}
function getVersionSortKey(tag, prefix, bumpingSuffix) {
  const commitDate = tag.commit.committedDate;
  const match = VERSION_PATTERN2.exec(removePrefix(tag.name, prefix));
  if (match === null) {
    return { core: [-1n, -1n, -1n], bump: -1n, commitDate };
  }
  return {
    core: [parseInteger(match[1] ?? ""), parseInteger(match[2] ?? ""), parseInteger(match[3] ?? "")],
    bump: getBumpNumber(match[4] ?? "", bumpingSuffix) ?? 0n,
    commitDate
  };
}
function compareSortKeys(a, b) {
  return compareIntegers(a.core[0], b.core[0]) || compareIntegers(a.core[1], b.core[1]) || compareIntegers(a.core[2], b.core[2]) || compareIntegers(a.bump, b.bump) || compareIntegers(a.commitDate, b.commitDate);
}
function getTagsSortedByVersion(repo, prefix, bumpingSuffix) {
  return repo.tags.map((tag) => ({ tag, key: getVersionSortKey(tag, prefix, bumpingSuffix) })).sort((a, b) => compareSortKeys(b.key, a.key)).map(({ tag }) => tag);
}
function getCurrentVersion2(repo, prefix, suffix, bumpingSuffix, referenceVersionSuffix) {
  const found = (tag, foundSuffix) => {
    logger5.debug(
      "get_current_version",
      `Found tag ${tag.name} (${tag.commit.hexsha}) with prefix "${prefix}" and suffix "${foundSuffix ?? "None"}"`
    );
    return tag;
  };
  for (const tag of getTagsSortedByVersion(repo, prefix, bumpingSuffix)) {
    if (!tag.name.startsWith(prefix)) {
      continue;
    }
    if (referenceVersionSuffix === null) {
      if (suffix === null) {
        const dashCount = count(tag.name, "-");
        if (tag.name.includes(bumpingSuffix) && dashCount === 1) {
          return found(tag, suffix);
        }
        if (dashCount === 0) {
          return found(tag, suffix);
        }
        continue;
      }
      if (tag.name.includes(suffix)) {
        return found(tag, suffix);
      }
      continue;
    }
    if (tag.name.endsWith(referenceVersionSuffix)) {
      return found(tag, referenceVersionSuffix);
    }
    if (suffix === null) {
      const dashCount = count(tag.name, "-");
      if (dashCount !== 1) {
        continue;
      }
      if (tag.name.includes(`-${bumpingSuffix}`)) {
        return found(tag, suffix);
      }
      continue;
    }
    if (tag.name.includes(`${suffix}-${bumpingSuffix}`)) {
      return found(tag, suffix);
    }
  }
  logger5.debug(
    "get_current_version",
    `Found no tags that have the prefix "${prefix}" and suffix "${suffix ?? "None"}" / "${referenceVersionSuffix ?? "None"}"`
  );
  return null;
}
function getNewCommits(repo, referenceTag, channelTag) {
  const exclude = [referenceTag, channelTag].filter((tag) => tag !== null).map((tag) => tag.commit.hexsha);
  let hexshas;
  try {
    hexshas = repo.revList(repo.headCommitHexsha, ...exclude.map((hexsha) => `^${hexsha}`));
  } catch (error) {
    if (error instanceof NoHeadCommitError) {
      logger5.warning("get_new_commits", `No commits found: ${error.message}`);
      return [];
    }
    throw error;
  }
  const newCommits = repo.commits(hexshas);
  if (exclude.length === 0) {
    logger5.debug(
      "get_new_commits",
      `No current version tag, analysing all ${newCommits.length} commit(s) of the history`
    );
  } else {
    logger5.debug(
      "get_new_commits",
      `Found ${newCommits.length} commit(s) that are not reachable from already released tags (${exclude.join(", ")})`
    );
  }
  for (const commit of newCommits) {
    logger5.debug("get_new_commits", `Commit ${commit.hexsha} will be analysed`);
  }
  return newCommits;
}
function analyzeCommits(repo, referenceVersionTag, currentVersion, channelVersionTag) {
  const newCommits = getNewCommits(repo, referenceVersionTag, channelVersionTag);
  const versionToBump = newCommits.reduce(
    (highest, commit) => Math.max(highest, parseCommitMessage(commit.message)),
    0 /* NO_RELEASE */
  );
  logger5.debug(
    "analyze_commits",
    `Version to bump is ${versionToBump} (0 = chore / unknown, 1 = patch, 2 = minor, 3 = major)`
  );
  const currentVersionOrDefault = currentVersion || "0.0.0";
  const currentVersionObj = Version.parse(currentVersionOrDefault);
  if (versionToBump === 1 /* PATCH */) {
    return [currentVersionObj.bumpPatch().toString(), true];
  }
  if (versionToBump === 2 /* MINOR */) {
    return [currentVersionObj.bumpMinor().toString(), true];
  }
  if (versionToBump === 3 /* MAJOR */) {
    return [currentVersionObj.bumpMajor().toString(), true];
  }
  return [currentVersionOrDefault, false];
}
function getNextVersion2(inputs, repo) {
  const referenceVersionTag = getCurrentVersion2(
    repo,
    inputs.prefix,
    inputs.suffix,
    inputs.bumpingSuffix,
    inputs.referenceVersionSuffix
  );
  const currentVersionTag = getCurrentVersion2(repo, inputs.prefix, inputs.suffix, inputs.bumpingSuffix, null);
  const currentVersionTagName = currentVersionTag !== null ? currentVersionTag.name : null;
  let referenceVersion = null;
  if (referenceVersionTag !== null) {
    referenceVersion = removePrefix(referenceVersionTag.name, inputs.prefix);
    if (inputs.referenceVersionSuffix !== null) {
      referenceVersion = replaceFirst(referenceVersion, `-${inputs.referenceVersionSuffix}`, "");
    }
    if (inputs.suffix !== null) {
      referenceVersion = replaceFirst(referenceVersion, `-${inputs.suffix}`, "");
    }
  }
  const [nextVersion, versionBumped] = analyzeCommits(
    repo,
    referenceVersionTag,
    referenceVersion,
    currentVersionTag
  );
  if (!versionBumped) {
    logger5.info("get_next_version", "No changes detected, version stays the same.");
    return [currentVersionTagName, nextVersion, versionBumped];
  }
  if (inputs.onlyBumpSuffix) {
    logger5.info("get_next_version", "Only the suffix will be incremented.");
    return [
      currentVersionTagName,
      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
      Version.parse(referenceVersion || "0.0.0").bumpPrerelease(inputs.bumpingSuffix).toString(),
      versionBumped
    ];
  }
  logger5.info("get_next_version", "Semantic Version will be incremented.");
  return [currentVersionTagName, nextVersion, versionBumped];
}

// src/algorithms/main-algorithm.ts
var logger6 = getLogger("wemogy.get-release-version-action");
var InputValueError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "InputValueError";
  }
};
var SuffixBumpError = class extends Error {
  constructor(tagName, bumpingSuffix) {
    super(
      `Cannot bump the suffix "${bumpingSuffix}": the tag ${tagName} already exists and its suffix has no number to increment (expected a tag like <version>-${bumpingSuffix}.<number>). Rename or delete the tag ${tagName}, or create the next tag by hand.`
    );
    this.name = "SuffixBumpError";
  }
};
function applySuffix(version, suffix) {
  if (suffix === null) {
    return version;
  }
  if (version.includes("-")) {
    return replaceFirst(version, "-", `-${suffix}-`);
  }
  return `${version}-${suffix}`;
}
function createTagIfMissing(repo, tagName, username, email) {
  const existingTag = repo.tags.find((tag) => tag.name === tagName);
  if (existingTag === void 0) {
    createGitTag(tagName, username, email);
    return;
  }
  const headSha = repo.headCommitHexsha;
  if (existingTag.commit.hexsha === headSha) {
    logger6.warning(
      "_create_tag_if_missing",
      `Tag ${tagName} already exists and points to HEAD (${headSha}), reusing it.`
    );
  } else {
    logger6.warning(
      "_create_tag_if_missing",
      `Tag ${tagName} already exists but points to ${existingTag.commit.hexsha} instead of HEAD (${headSha}), reusing it instead of failing.`
    );
  }
}
function mainAlgorithm(inputs) {
  logger6.debug("main_algorithm", `Inputs: ${JSON.stringify(inputs)}`);
  if (inputs.createTag) {
    if (inputs.gitEmail === null || inputs.gitUsername === null) {
      throw new InputValueError("git email and username are required when a tag should be created!");
    }
  }
  const repo = new Repo(process.cwd());
  let nextVersion;
  if (inputs.mode === "semantic") {
    nextVersion = getNextVersion2(inputs, repo);
  } else if (inputs.mode === "hash-based") {
    nextVersion = getNextVersion(inputs, repo);
  } else {
    throw new InputValueError(
      `Expected input "mode" to be either "semantic" or "hash-based", but got "${inputs.mode}".`
    );
  }
  const [previousVersionTagName, , versionBumped] = nextVersion;
  let bareVersion = nextVersion[1];
  let newVersion = applySuffix(bareVersion, inputs.suffix);
  let newVersionTagName = `${inputs.prefix}${newVersion}`;
  const newTagNeeded = versionBumped || !newVersionTagName.includes("0.0.0") && previousVersionTagName !== newVersionTagName;
  if (inputs.onlyBumpSuffix && inputs.mode === "semantic" && newTagNeeded) {
    const existingTagNames = new Set(repo.tags.map((tag) => tag.name));
    while (existingTagNames.has(newVersionTagName)) {
      logger6.warning(
        "main_algorithm",
        `Tag ${newVersionTagName} already exists; bumping ${inputs.bumpingSuffix} to avoid a collision`
      );
      const bumpedVersion = Version.parse(bareVersion).bumpPrerelease(inputs.bumpingSuffix).toString();
      if (bumpedVersion === bareVersion) {
        throw new SuffixBumpError(newVersionTagName, inputs.bumpingSuffix);
      }
      bareVersion = bumpedVersion;
      newVersion = applySuffix(bareVersion, inputs.suffix);
      newVersionTagName = `${inputs.prefix}${newVersion}`;
    }
  }
  if (inputs.createTag && newTagNeeded) {
    if (inputs.gitEmail === null || inputs.gitUsername === null) {
      throw new InputValueError("git email and username are required when a tag should be created!");
    }
    createTagIfMissing(repo, newVersionTagName, inputs.gitUsername, inputs.gitEmail);
  }
  const outputs = {
    version: newVersion,
    versionName: newVersionTagName,
    previousVersion: removePrefix(previousVersionTagName ?? "", inputs.prefix),
    previousVersionName: previousVersionTagName ?? "",
    tagCreated: newTagNeeded
  };
  logger6.info("main_algorithm", `Outputs: ${JSON.stringify(outputs)}`);
  return outputs;
}

// src/algorithms/cli.ts
var INPUTS = [
  ["--prefix", "prefix", "v", "The prefix that should be prepended to the version."],
  ["--suffix", "suffix", "NONE", "The suffix that should be appended to the version (e.g. `beta`)."],
  [
    "--reference-version-suffix",
    "reference_version_suffix",
    "NONE",
    "The suffix that should be replaced with the value in `suffix`."
  ],
  [
    "--bumping-suffix",
    "bumping_suffix",
    "hotfix",
    "The suffix to append to the version (or increment if it already exists) if `only-bump-suffix` is `true`."
  ],
  [
    "--only-bump-suffix",
    "only_bump_suffix",
    "false",
    "Bump the `bumping-suffix` instead of the version if changes were detected."
  ],
  ["--create-tag", "create_tag", "true", "Create a git tag for the version and push it if a remote is configured."],
  [
    "--git-username",
    "git_username",
    "NONE",
    "The username for creating the (annotated) git tag. Use `NONE` for no username."
  ],
  [
    "--git-email",
    "git_email",
    "NONE",
    "The email address for creating the (annotated) git tag. Use `NONE` for no email address."
  ],
  ["--mode", "mode", "semantic", "The mode to use for determining the next version."]
];
var OPTION_DEFINITIONS = [
  {
    optionStrings: ["-h", "--help"],
    option: { kind: "help", dest: "help", help: "show this help message and exit" }
  },
  {
    optionStrings: ["-v", "--verbose"],
    option: { kind: "flag", dest: "verbose", help: "Print debug messages to stdout." }
  },
  ...INPUTS.map(
    ([optionString, dest, defaultValue, help]) => ({
      optionStrings: [optionString],
      option: {
        kind: "value",
        dest,
        defaultValue,
        help,
        ...dest === "mode" ? { choices: ["semantic", "hash-based"] } : {}
      }
    })
  )
];
function getArgumentsFromEnvironment(env) {
  const args = [];
  for (const [optionString] of INPUTS) {
    const value = env[`INPUT_${optionString.slice(2).toUpperCase()}`];
    if (value !== void 0) {
      args.push(optionString, value);
    }
  }
  return args;
}
function cliEntrypoint(args, env) {
  const parser = new ArgumentParser(
    "get-release-version-action",
    "A GitHub Action to determine the next version by checking the commit history for Conventional Commits with support for hotfix changes.",
    OPTION_DEFINITIONS
  );
  const parsed = parser.parse([...getArgumentsFromEnvironment(env), ...args]);
  const verbose = parsed.flags.has("verbose");
  setupLogging(verbose);
  const outputs = mainAlgorithm(parseInputs(parsed.values));
  writeGithubOutput(toGithubOutput(outputs));
  if (verbose) {
    logGithubOutput();
  }
}

// src/index.ts
function trustWorkingDirectory(env) {
  if (env.GITHUB_ACTIONS !== "true") {
    return;
  }
  const configCount = Number.parseInt(env.GIT_CONFIG_COUNT ?? "0", 10) || 0;
  env[`GIT_CONFIG_KEY_${configCount}`] = "safe.directory";
  env[`GIT_CONFIG_VALUE_${configCount}`] = process.cwd();
  env.GIT_CONFIG_COUNT = String(configCount + 1);
}
function main() {
  try {
    trustWorkingDirectory(process.env);
    cliEntrypoint(process.argv.slice(2), process.env);
    return 0;
  } catch (error) {
    if (error instanceof ArgumentParserExit) {
      (error.isError ? process.stderr : process.stdout).write(error.message);
      return error.exitCode;
    }
    process.stderr.write(`${error instanceof Error ? error.stack ?? String(error) : String(error)}
`);
    return 1;
  }
}
process.exitCode = main();
