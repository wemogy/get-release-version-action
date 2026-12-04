/** Get the next version based on the hash of the latest commit. */
import type { Inputs } from '../models/inputs';
import type { GetNextVersionOutput } from '../models/outputs';
import { getSortedTags, type Repo } from '../utils/git';
import { getLogger } from '../utils/logger';

const logger = getLogger('wemogy.get-release-version-action.hash-based');

/**
 * Build a hash-based tag name by slicing the hash to the first seven characters.
 * Git often abbreviates hashes to seven characters as this is usually enough to uniquely identify a commit.
 */
function buildTagName(prefix: string, hexsha: string, suffix: string | null): string {
    return prefix + hexsha.slice(0, 7) + (suffix !== null ? `-${suffix}` : '');
}

/**
 * Get the current version (= the latest git tag that matches the versioning schema).
 * If there are no tags, return `null`.
 */
function getCurrentVersion(repo: Repo, prefix: string, suffix: string | null): string | null {
    for (const tag of getSortedTags(repo)) {
        const tagName = buildTagName(prefix, tag.commit.hexsha, suffix);

        if (tag.name === tagName) {
            logger.debug('get_current_version', `Found tag ${tag.name} (${tag.commit.hexsha.slice(0, 7)})`);
            return tag.commit.hexsha.slice(0, 7);
        }
    }

    logger.debug(
        'get_current_version',
        `Found no tags that have the prefix ${prefix} and the suffix ${suffix ?? 'None'}`
    );
    return null;
}

/**
 * Get the next version based on the hash of the latest commit.
 *
 * @returns The current version name, the next version and if the version was bumped.
 */
export function getNextVersion(inputs: Inputs, repo: Repo): GetNextVersionOutput {
    const currentVersion = getCurrentVersion(repo, inputs.prefix, inputs.referenceVersionSuffix);

    const nextVersion = repo.headCommitHexsha.slice(0, 7);
    const versionBumped = currentVersion !== nextVersion;

    if (!versionBumped) {
        logger.info('get_next_version', 'No changes detected, version stays the same.');
    } else {
        logger.info('get_next_version', 'Hash based version will be bumped.');
    }

    return [currentVersion, nextVersion, versionBumped];
}
