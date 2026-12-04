/** Get the next version based on conventional commits and semantic versioning. */
import type { Inputs } from '../models/inputs';
import type { GetNextVersionOutput } from '../models/outputs';
import { LevelBump, parseCommitMessage } from '../utils/angular-commit-parser';
import { NoHeadCommitError, type Commit, type Repo, type TagReference } from '../utils/git';
import { getLogger } from '../utils/logger';
import { compareIntegers, count, isDigit, parseInteger, removePrefix, replaceFirst } from '../utils/python';
import { Version } from '../utils/semver';

const logger = getLogger('wemogy.get-release-version-action.semantic');

/**
 * Build metadata (`+build.1`) is accepted and ignored: it does not take part in the order of versions.
 * `\p{Nd}` is Python's `\d`.
 */
const VERSION_PATTERN = /^(\p{Nd}+)\.(\p{Nd}+)\.(\p{Nd}+)(?:-([^+]+))?(?:\+[^\n]*)?\n?$/u;

interface VersionSortKey {
    readonly core: readonly [bigint, bigint, bigint];
    readonly bump: bigint;
    readonly commitDate: bigint;
}

/**
 * Get the number of the bumping suffix at the end of a prerelease: `3` for `hotfix.3` and `beta-hotfix.3`.
 *
 * This is the Python pattern `(?:^|-)<bumping suffix>\.(\d+)$`, searched in the prerelease.
 */
function getBumpNumber(prerelease: string, bumpingSuffix: string): bigint | null {
    // Python's "$" also matches before a newline at the end.
    prerelease = prerelease.endsWith('\n') ? prerelease.slice(0, -1) : prerelease;

    const lastDot = prerelease.lastIndexOf('.');

    if (lastDot === -1) {
        return null;
    }

    const head = prerelease.slice(0, lastDot);
    const digits = prerelease.slice(lastDot + 1);

    if (digits === '' || !Array.from(digits).every(isDigit) || !head.endsWith(bumpingSuffix)) {
        return null;
    }

    const before = head.slice(0, head.length - bumpingSuffix.length);

    return before === '' || before.endsWith('-') ? parseInteger(digits) : null;
}

/**
 * Get the key that orders the tags of a repository by the version they name.
 *
 * The key is `(major, minor, patch)`, then the number of the bumping suffix (`v1.2.3-hotfix.2` is newer
 * than `v1.2.3`) and only then the date of the commit the tag points at. Tags that name no version get the
 * lowest key.
 *
 * The commit date alone is not a usable order: a tag that was created by hand, or by another tool, can point
 * at an older commit than the tag of a lower version. Ordered by date, that lower version becomes the current
 * one and the next release is numbered below a version that already exists.
 */
export function getVersionSortKey(tag: TagReference, prefix: string, bumpingSuffix: string): VersionSortKey {
    const commitDate = tag.commit.committedDate;
    const match = VERSION_PATTERN.exec(removePrefix(tag.name, prefix));

    if (match === null) {
        return { core: [-1n, -1n, -1n], bump: -1n, commitDate };
    }

    return {
        core: [parseInteger(match[1] ?? ''), parseInteger(match[2] ?? ''), parseInteger(match[3] ?? '')],
        bump: getBumpNumber(match[4] ?? '', bumpingSuffix) ?? 0n,
        commitDate
    };
}

function compareSortKeys(a: VersionSortKey, b: VersionSortKey): number {
    return (
        compareIntegers(a.core[0], b.core[0]) ||
        compareIntegers(a.core[1], b.core[1]) ||
        compareIntegers(a.core[2], b.core[2]) ||
        compareIntegers(a.bump, b.bump) ||
        compareIntegers(a.commitDate, b.commitDate)
    );
}

/**
 * Get all tags of a repo, from the highest version to the lowest (see {@link getVersionSortKey}).
 *
 * The sort is stable: tags with the same key stay in the order of `repo.tags`, which is ordered by name.
 */
function getTagsSortedByVersion(repo: Repo, prefix: string, bumpingSuffix: string): TagReference[] {
    return repo.tags
        .map(tag => ({ tag, key: getVersionSortKey(tag, prefix, bumpingSuffix) }))
        .sort((a, b) => compareSortKeys(b.key, a.key))
        .map(({ tag }) => tag);
}

/**
 * Get the current version (= the git tag with the highest version that matches the versioning schema).
 * If there are no tags, return `null`.
 */
function getCurrentVersion(
    repo: Repo,
    prefix: string,
    suffix: string | null,
    bumpingSuffix: string,
    referenceVersionSuffix: string | null
): TagReference | null {
    const found = (tag: TagReference, foundSuffix: string | null): TagReference => {
        logger.debug(
            'get_current_version',
            `Found tag ${tag.name} (${tag.commit.hexsha}) with prefix "${prefix}" and suffix "${foundSuffix ?? 'None'}"`
        );
        return tag;
    };

    for (const tag of getTagsSortedByVersion(repo, prefix, bumpingSuffix)) {
        if (!tag.name.startsWith(prefix)) {
            continue;
        }

        if (referenceVersionSuffix === null) {
            if (suffix === null) {
                const dashCount = count(tag.name, '-');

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

        // Check if the not bumped version has the reference version suffix
        if (tag.name.endsWith(referenceVersionSuffix)) {
            return found(tag, referenceVersionSuffix);
        }

        // Check if the bumped version has the current suffix
        if (suffix === null) {
            const dashCount = count(tag.name, '-');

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

    logger.debug(
        'get_current_version',
        `Found no tags that have the prefix "${prefix}" and suffix "${suffix ?? 'None'}" / ` +
            `"${referenceVersionSuffix ?? 'None'}"`
    );
    return null;
}

/**
 * Get all commits that are reachable from `HEAD` but not from the given tags.
 *
 * The range is resolved by ancestry (`git rev-list HEAD ^<reference_tag> ^<channel_tag>`) instead of by
 * commit date. A branch that stays open across another release has commits that are older than the newer
 * tag, so a date-ordered walk reaches the tag first and never sees them (see issue #86).
 *
 * @param referenceTag The version the next version is calculated from (may live on another channel).
 *      Commits reachable from it are already released and are excluded.
 * @param channelTag The latest version on the current channel. Commits reachable from it are already
 *      released on this channel (e.g. cherry-picked hotfixes) and must not be counted again, even though
 *      they are not reachable from `referenceTag`.
 */
function getNewCommits(repo: Repo, referenceTag: TagReference | null, channelTag: TagReference | null): Commit[] {
    const exclude = [referenceTag, channelTag].filter(tag => tag !== null).map(tag => tag.commit.hexsha);
    let hexshas: string[];

    try {
        hexshas = repo.revList(repo.headCommitHexsha, ...exclude.map(hexsha => `^${hexsha}`));
    } catch (error) {
        if (error instanceof NoHeadCommitError) {
            // HEAD has no commit (e.g. an empty repository).
            logger.warning('get_new_commits', `No commits found: ${error.message}`);
            return [];
        }

        throw error;
    }

    const newCommits = repo.commits(hexshas);

    if (exclude.length === 0) {
        logger.debug(
            'get_new_commits',
            `No current version tag, analysing all ${newCommits.length} commit(s) of the history`
        );
    } else {
        logger.debug(
            'get_new_commits',
            `Found ${newCommits.length} commit(s) that are not reachable from already released tags ` +
                `(${exclude.join(', ')})`
        );
    }

    for (const commit of newCommits) {
        logger.debug('get_new_commits', `Commit ${commit.hexsha} will be analysed`);
    }

    return newCommits;
}

/** Determine the next version. */
function analyzeCommits(
    repo: Repo,
    referenceVersionTag: TagReference | null,
    currentVersion: string | null,
    channelVersionTag: TagReference | null
): [nextVersion: string, versionBumped: boolean] {
    // 1. Collect all commits that are reachable from HEAD but not from an already released tag
    const newCommits = getNewCommits(repo, referenceVersionTag, channelVersionTag);

    // 2. Apply conventional commits to the list
    // 3. Check if the list contains major, minor or patch
    // The maximum of the levels is the version needed to be bumped
    const versionToBump = newCommits.reduce<LevelBump>(
        (highest, commit) => Math.max(highest, parseCommitMessage(commit.message)),
        LevelBump.NO_RELEASE
    );

    logger.debug(
        'analyze_commits',
        `Version to bump is ${versionToBump} (0 = chore / unknown, 1 = patch, 2 = minor, 3 = major)`
    );

    // 4. Bump the version
    // An empty version counts like no version (the tag is the prefix and nothing else).
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
    const currentVersionOrDefault = currentVersion || '0.0.0';
    const currentVersionObj = Version.parse(currentVersionOrDefault);

    if (versionToBump === LevelBump.PATCH) {
        return [currentVersionObj.bumpPatch().toString(), true];
    }

    if (versionToBump === LevelBump.MINOR) {
        return [currentVersionObj.bumpMinor().toString(), true];
    }

    if (versionToBump === LevelBump.MAJOR) {
        return [currentVersionObj.bumpMajor().toString(), true];
    }

    return [currentVersionOrDefault, false];
}

/**
 * Get the next version based on conventional commits and semantic versioning.
 *
 * @returns The current version name, the next version and if the version was bumped.
 */
export function getNextVersion(inputs: Inputs, repo: Repo): GetNextVersionOutput {
    // The reference version is the latest version, possibly on another branch / channel.
    // It is used to get the next version.
    const referenceVersionTag = getCurrentVersion(
        repo,
        inputs.prefix,
        inputs.suffix,
        inputs.bumpingSuffix,
        inputs.referenceVersionSuffix
    );

    // The current version is the latest version on this branch / channel.
    // It is the version in the previous-version action output.
    const currentVersionTag = getCurrentVersion(repo, inputs.prefix, inputs.suffix, inputs.bumpingSuffix, null);
    const currentVersionTagName = currentVersionTag !== null ? currentVersionTag.name : null;

    // Remove the prefix and suffix from the reference version
    let referenceVersion: string | null = null;

    if (referenceVersionTag !== null) {
        referenceVersion = removePrefix(referenceVersionTag.name, inputs.prefix);

        if (inputs.referenceVersionSuffix !== null) {
            referenceVersion = replaceFirst(referenceVersion, `-${inputs.referenceVersionSuffix}`, '');
        }

        if (inputs.suffix !== null) {
            referenceVersion = replaceFirst(referenceVersion, `-${inputs.suffix}`, '');
        }
    }

    const [nextVersion, versionBumped] = analyzeCommits(
        repo,
        referenceVersionTag,
        referenceVersion,
        currentVersionTag
    );

    // No change that requires a semantic version increase
    if (!versionBumped) {
        logger.info('get_next_version', 'No changes detected, version stays the same.');
        return [currentVersionTagName, nextVersion, versionBumped];
    }

    // Hotfix
    if (inputs.onlyBumpSuffix) {
        logger.info('get_next_version', 'Only the suffix will be incremented.');

        return [
            currentVersionTagName,
            // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
            Version.parse(referenceVersion || '0.0.0')
                .bumpPrerelease(inputs.bumpingSuffix)
                .toString(),
            versionBumped
        ];
    }

    // Example case: New Release
    logger.info('get_next_version', 'Semantic Version will be incremented.');
    return [currentVersionTagName, nextVersion, versionBumped];
}
