/**
 * Utilities for working with git repositories.
 *
 * All git work is done with the `git` command line. The Python implementation reads the repository with
 * GitPython, so the functions here reproduce what GitPython (3.1.43) returns: which directory counts as a
 * repository, the order of the tags, the message and the date of a commit.
 */
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize } from 'node:path';

import { runCommand } from './commands';
import { getLogger } from './logger';
import { compareStrings, parseInteger, strip } from './python';

const logger = getLogger('wemogy.get-release-version-action');

/** Raised when the directory is no git repository (GitPython: `InvalidGitRepositoryError`). */
export class InvalidGitRepositoryError extends Error {
    constructor(path: string) {
        super(`${path} is no git repository`);
        this.name = 'InvalidGitRepositoryError';
    }
}

/** Raised when `HEAD` has no commit, e.g. in an empty repository (GitPython: `ValueError`). */
export class NoHeadCommitError extends Error {
    constructor() {
        super('HEAD does not point to a commit');
        this.name = 'NoHeadCommitError';
    }
}

/** Raised when a git command exits with a non-zero exit code (GitPython: `GitCommandError`). */
export class GitCommandError extends Error {
    constructor(args: readonly string[], status: number | null, stderr: string) {
        super(`git ${args.join(' ')} failed with exit code ${status ?? 'null'}:\n${stderr}`);
        this.name = 'GitCommandError';
    }
}

/** A commit, with the properties the action needs. */
export interface Commit {
    /** The full hash of the commit. */
    readonly hexsha: string;

    /** The commit message, exactly as stored (no whitespace is stripped). */
    readonly message: string;

    /** The committer date as seconds since the epoch. */
    readonly committedDate: bigint;
}

/** A tag and the commit it points at (through any number of annotated tag objects). */
export interface TagReference {
    readonly name: string;
    readonly commit: Commit;
}

// --- Which directory is a repository (GitPython: git/repo/fun.py and Repo.__init__)

function isDirectory(path: string): boolean {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

function isFile(path: string): boolean {
    return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

function isLink(path: string): boolean {
    return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
}

function isGitDirectory(path: string): boolean {
    if (!isDirectory(path)) {
        return false;
    }

    if (
        (isDirectory(join(path, 'objects')) || process.env.GIT_OBJECT_DIRECTORY !== undefined) &&
        isDirectory(join(path, 'refs'))
    ) {
        const head = join(path, 'HEAD');
        return isFile(head) || (isLink(head) && readlinkSync(head).startsWith('refs'));
    }

    return false;
}

function findSubmoduleGitDirectory(path: string): string | null {
    if (isGitDirectory(path)) {
        return path;
    }

    let content: string;

    try {
        content = readFileSync(path, 'utf8').replace(/\s+$/, '');
    } catch {
        // It's probably not a file.
        return null;
    }

    if (!content.startsWith('gitdir: ')) {
        return null;
    }

    let target = content.slice('gitdir: '.length);

    if (!isAbsolute(target)) {
        target = normalize(join(dirname(path), target));
    }

    return findSubmoduleGitDirectory(target);
}

function findWorktreeGitDirectory(dotGit: string): string | null {
    if (!isFile(dotGit)) {
        return null;
    }

    for (const line of readFileSync(dotGit, 'utf8').split(/\r\n|\r|\n/)) {
        const parts = strip(line).split(': ');

        if (parts.length !== 2) {
            return null;
        }

        if (parts[0] === 'gitdir') {
            return parts[1] ?? null;
        }
    }

    return null;
}

/**
 * Whether GitPython's `Repo(path)` accepts the directory: it is a git directory itself (a bare repository) or it
 * contains a `.git` directory or file. Unlike git, the parent directories are not searched.
 */
function isRepository(path: string): boolean {
    if (isGitDirectory(path)) {
        return true;
    }

    const dotGit = join(path, '.git');

    return findSubmoduleGitDirectory(dotGit) !== null || findWorktreeGitDirectory(dotGit) !== null;
}

// --- Reading objects

function runGit(args: readonly string[], input?: string): Buffer {
    const process = spawnSync('git', args, {
        input: input ?? '',
        stdio: ['pipe', 'pipe', 'pipe'],
        maxBuffer: Infinity
    });

    if (process.error !== undefined) {
        throw process.error;
    }

    if (process.status !== 0) {
        throw new GitCommandError(args, process.status, process.stderr.toString('utf8'));
    }

    return process.stdout;
}

const LINE_FEED = 0x0a;
const PYTHON_BYTES_WHITESPACE = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20]);

/** Python's `bytes.strip()`. */
function stripBytes(value: Buffer): Buffer {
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

function startsWith(value: Buffer, prefix: string): boolean {
    return value.subarray(0, prefix.length).toString('latin1') === prefix;
}

/** GitPython's `_re_actor_epoch`: the date of an `author` / `committer` line of a commit. */
const ACTOR_EPOCH_PATTERN = /^[^\n]+? [^\n]* (\p{Nd}+) [+-]\p{Nd}+[^\n]*$/u;

/**
 * Parse the content of a commit object like GitPython's `Commit._deserialize`.
 *
 * The message is everything after the headers, decoded as UTF-8 (invalid bytes are replaced). GitPython 3.1.43
 * never recognises the `encoding` header (it compares ten bytes of the line with the nine bytes of `encoding `),
 * so other encodings are decoded as UTF-8 as well.
 */
function parseCommit(hexsha: string, data: Buffer): Commit {
    let offset = 0;

    const readLine = (): Buffer => {
        const end = data.indexOf(LINE_FEED, offset);
        const line = end === -1 ? data.subarray(offset) : data.subarray(offset, end + 1);
        offset += line.length;
        return line;
    };

    // The tree
    readLine();

    // The parents, followed by the author
    let line = readLine();

    while (startsWith(line, 'parent')) {
        line = readLine();
    }

    const committerLine = readLine();

    // Skip mergetag blocks
    line = readLine();

    while (startsWith(line, 'mergetag ')) {
        line = readLine();

        while (startsWith(line, ' ')) {
            line = readLine();
        }
    }

    // Skip the other headers, up to the empty line before the message
    let header = stripBytes(line);

    while (header.length > 0) {
        if (startsWith(header, 'gpgsig ')) {
            let isNextHeader = false;

            for (;;) {
                const signatureLine = readLine();

                if (signatureLine.length === 0) {
                    break;
                }

                if (!startsWith(signatureLine, ' ')) {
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

    const epoch = ACTOR_EPOCH_PATTERN.exec(committerLine.toString('utf8').replace(/\n$/, ''))?.[1];

    return {
        hexsha,
        message: data.subarray(offset).toString('utf8'),
        committedDate: epoch === undefined ? 0n : parseInteger(epoch)
    };
}

/**
 * Read the commits with the given names (hashes or revisions like `refs/tags/v1.0.0^{commit}`) with one
 * `git cat-file --batch` process.
 *
 * @returns The commits in the order of the names, `null` for a name that is no commit.
 */
function readCommits(names: readonly string[]): (Commit | null)[] {
    if (names.length === 0) {
        return [];
    }

    const output = runGit(['cat-file', '--batch'], names.map(name => `${name}\n`).join(''));
    const commits: (Commit | null)[] = [];
    let offset = 0;

    for (const name of names) {
        const headerEnd = output.indexOf(LINE_FEED, offset);

        if (headerEnd === -1) {
            throw new Error(`Unexpected output of git cat-file for ${name}`);
        }

        const header = output.subarray(offset, headerEnd).toString('utf8');
        const match = /^([0-9a-f]+) (\S+) (\d+)$/.exec(header);
        offset = headerEnd + 1;

        if (match === null) {
            // "<name> missing" (or ambiguous, ...): the name is no object
            commits.push(null);
            continue;
        }

        const [, hexsha = '', type, size = '0'] = match;
        const data = output.subarray(offset, offset + Number(size));
        offset += Number(size) + 1;

        commits.push(type === 'commit' ? parseCommit(hexsha, data) : null);
    }

    return commits;
}

/** A git repository in the given directory (like GitPython's `Repo(path)`). */
export class Repo {
    private cachedTags: TagReference[] | null = null;

    /**
     * @throws InvalidGitRepositoryError If the directory itself is no git repository. Its parent directories
     *      are not searched.
     */
    constructor(path: string) {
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
    get tags(): TagReference[] {
        if (this.cachedTags !== null) {
            return this.cachedTags;
        }

        const refs = runGit(['for-each-ref', '--format=%(refname)', 'refs/tags'])
            .toString('utf8')
            .split('\n')
            .filter(ref => ref !== '')
            .sort(compareStrings);

        const commits = readCommits(refs.map(ref => `${ref}^{commit}`));

        this.cachedTags = refs.map((ref, index) => {
            const commit = commits[index];

            if (commit === null || commit === undefined) {
                throw new Error(`Cannot resolve commit as tag ${ref} does not point at a commit`);
            }

            return { name: ref.slice('refs/tags/'.length), commit };
        });

        return this.cachedTags;
    }

    /**
     * The hash of the commit on `HEAD`.
     *
     * @throws NoHeadCommitError If `HEAD` has no commit (e.g. in a repository without commits).
     */
    get headCommitHexsha(): string {
        const process = spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], {
            stdio: ['ignore', 'pipe', 'pipe'],
            encoding: 'utf8'
        });

        if (process.error !== undefined) {
            throw process.error;
        }

        const hexsha = process.stdout.trim();

        if (process.status !== 0 || hexsha === '') {
            throw new NoHeadCommitError();
        }

        return hexsha;
    }

    /** Run `git rev-list` with the given arguments and return the hashes it lists. */
    revList(...args: string[]): string[] {
        return runGit(['rev-list', ...args])
            .toString('utf8')
            .split(/\s+/)
            .filter(hexsha => hexsha !== '');
    }

    /** Read the commits with the given hashes. */
    commits(hexshas: readonly string[]): Commit[] {
        return readCommits(hexshas).map((commit, index) => {
            if (commit === null) {
                throw new Error(`${hexshas[index] ?? ''} is no commit`);
            }

            return commit;
        });
    }
}

/** Create a new git tag for the given version and push it if a remote is configured. */
export function createGitTag(version: string, username: string, email: string): void {
    logger.info('create_git_tag', `Setting git username and email to ${username} <${email}>`);
    runCommand('git', 'config', 'user.email', email);
    runCommand('git', 'config', 'user.name', username);

    logger.info('create_git_tag', `Creating tag ${version}`);

    // Create the tag
    runCommand('git', 'tag', '--annotate', '--message', `Release ${version}`, version);

    const gitRemote = runCommand('git', 'remote', 'show');

    if (gitRemote === '') {
        logger.info('create_git_tag', 'No remote found, skipping pushing');
        return;
    }

    runCommand('git', 'push', 'origin', version);

    logger.info('create_git_tag', `Pushed tag ${version} to remote`);
}

/** Get all tags of a repo sorted by the time of the referenced commit, newest to oldest. */
export function getSortedTags(repo: Repo): TagReference[] {
    // The sort is stable: tags on commits of the same time stay in the order of their names.
    return [...repo.tags].sort((a, b) =>
        a.commit.committedDate < b.commit.committedDate ? 1 : a.commit.committedDate > b.commit.committedDate ? -1 : 0
    );
}
