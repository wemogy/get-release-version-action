/** Utilities for working with the GitHub actions output. */
import { readFileSync, writeFileSync } from 'node:fs';

import { getLogger } from './logger';

const logger = getLogger('wemogy.get-release-version-action');

/** Print the contents of the GITHUB_OUTPUT file. */
export function logGithubOutput(): void {
    const filePath = process.env.GITHUB_OUTPUT;

    if (filePath === undefined || filePath === '') {
        logger.warning('log_github_output', 'GITHUB_OUTPUT not in environment, skipping GitHub actions output');
        return;
    }

    try {
        const content = readFileSync(filePath, 'utf8');
        logger.debug('log_github_output', `Content of GITHUB_OUTPUT file "${filePath}":\n${content}`);
    } catch (error) {
        // Catching every error since this function is not necessary for the action to run
        logger.warning(
            'log_github_output',
            `An exception was ignored while trying to get contents of GITHUB_OUTPUT file\n${String(error)}`
        );
    }
}

/**
 * Write the specified string to the GitHub actions output.
 * This will overwrite any other content!
 */
export function writeGithubOutput(value: string): void {
    const filePath = process.env.GITHUB_OUTPUT;

    if (filePath === undefined || filePath === '') {
        logger.warning('write_github_output', 'GITHUB_OUTPUT not in environment, skipping GitHub actions output');
        return;
    }

    writeFileSync(filePath, value, 'utf8');
}
