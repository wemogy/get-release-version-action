/** The main algorithm. */
import type { Inputs } from '../models/inputs';
import type { GetNextVersionOutput, Outputs } from '../models/outputs';
import { createGitTag, Repo } from '../utils/git';
import { getLogger } from '../utils/logger';
import { removePrefix, replaceFirst } from '../utils/python';
import { Version } from '../utils/semver';
import { getNextVersion as getNextVersionHash } from './hash-based';
import { getNextVersion as getNextSemanticVersion } from './semantic';

const logger = getLogger('wemogy.get-release-version-action');

/** Raised for inputs that do not fit together (Python: `ValueError`). */
export class InputValueError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InputValueError';
    }
}

/**
 * Raised when the bumping suffix of the current version has no number to count on from, so that no free tag
 * name can be found. The Python implementation never exits in this case.
 */
export class SuffixBumpError extends Error {
    constructor(tagName: string, bumpingSuffix: string) {
        super(
            `Cannot bump the suffix "${bumpingSuffix}": the tag ${tagName} already exists and its suffix has no ` +
                `number to increment (expected a tag like <version>-${bumpingSuffix}.<number>). ` +
                `Rename or delete the tag ${tagName}, or create the next tag by hand.`
        );
        this.name = 'SuffixBumpError';
    }
}

/** Insert `suffix` before the prerelease (if any), matching the action's legacy tag naming. */
function applySuffix(version: string, suffix: string | null): string {
    if (suffix === null) {
        return version;
    }

    if (version.includes('-')) {
        // The suffix goes before the bumping suffix, so replace the first dash.
        return replaceFirst(version, '-', `-${suffix}-`);
    }

    return `${version}-${suffix}`;
}

/**
 * Create the tag `tagName` on `HEAD` unless a tag with that name already exists.
 *
 * An already existing tag is reused instead of failing with `fatal: tag 'X' already exists`. This happens
 * when a previous run of the pipeline already tagged the version but failed afterwards and got re-run, or when
 * a tag of that name was created outside of the action.
 */
function createTagIfMissing(repo: Repo, tagName: string, username: string, email: string): void {
    const existingTag = repo.tags.find(tag => tag.name === tagName);

    if (existingTag === undefined) {
        createGitTag(tagName, username, email);
        return;
    }

    const headSha = repo.headCommitHexsha;

    if (existingTag.commit.hexsha === headSha) {
        logger.warning(
            '_create_tag_if_missing',
            `Tag ${tagName} already exists and points to HEAD (${headSha}), reusing it.`
        );
    } else {
        logger.warning(
            '_create_tag_if_missing',
            `Tag ${tagName} already exists but points to ${existingTag.commit.hexsha} instead of HEAD (${headSha}), ` +
                'reusing it instead of failing.'
        );
    }
}

/** The main algorithm. */
export function mainAlgorithm(inputs: Inputs): Outputs {
    logger.debug('main_algorithm', `Inputs: ${JSON.stringify(inputs)}`);

    // If create_tag is true, a git email address and a username are required.
    if (inputs.createTag) {
        if (inputs.gitEmail === null || inputs.gitUsername === null) {
            throw new InputValueError('git email and username are required when a tag should be created!');
        }
    }

    const repo = new Repo(process.cwd());
    let nextVersion: GetNextVersionOutput;

    if (inputs.mode === 'semantic') {
        nextVersion = getNextSemanticVersion(inputs, repo);
    } else if (inputs.mode === 'hash-based') {
        nextVersion = getNextVersionHash(inputs, repo);
    } else {
        throw new InputValueError(
            `Expected input "mode" to be either "semantic" or "hash-based", but got "${inputs.mode}".`
        );
    }

    const [previousVersionTagName, , versionBumped] = nextVersion;
    let bareVersion = nextVersion[1];

    let newVersion = applySuffix(bareVersion, inputs.suffix);
    let newVersionTagName = `${inputs.prefix}${newVersion}`;

    const newTagNeeded =
        versionBumped || (!newVersionTagName.includes('0.0.0') && previousVersionTagName !== newVersionTagName);

    // Collision avoidance for suffix bumps: if the computed tag name already exists (e.g. left over from a
    // reverted deploy), keep bumping the prerelease counter until the name is free. This is only safe for
    // `only_bump_suffix` mode, where "bump further" just means incrementing the hotfix counter.
    if (inputs.onlyBumpSuffix && inputs.mode === 'semantic' && newTagNeeded) {
        const existingTagNames = new Set(repo.tags.map(tag => tag.name));

        while (existingTagNames.has(newVersionTagName)) {
            logger.warning(
                'main_algorithm',
                `Tag ${newVersionTagName} already exists; bumping ${inputs.bumpingSuffix} to avoid a collision`
            );

            const bumpedVersion = Version.parse(bareVersion).bumpPrerelease(inputs.bumpingSuffix).toString();

            // The only deliberate difference to the Python implementation, which loops forever here: a
            // prerelease without a number (v1.2.2-hotfix) cannot be incremented, so the same tag name would
            // be computed again and again.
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
            throw new InputValueError('git email and username are required when a tag should be created!');
        }

        createTagIfMissing(repo, newVersionTagName, inputs.gitUsername, inputs.gitEmail);
    }

    const outputs: Outputs = {
        version: newVersion,
        versionName: newVersionTagName,
        previousVersion: removePrefix(previousVersionTagName ?? '', inputs.prefix),
        previousVersionName: previousVersionTagName ?? '',
        tagCreated: newTagNeeded
    };

    logger.info('main_algorithm', `Outputs: ${JSON.stringify(outputs)}`);
    return outputs;
}
