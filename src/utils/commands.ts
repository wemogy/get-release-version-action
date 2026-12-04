/** Utilities for running commands. */
import { spawnSync } from 'node:child_process';

import { getLogger } from './logger';

const logger = getLogger('wemogy.get-release-version-action');

/** Raised when a command exits with a non-zero exit code (Python: `subprocess.CalledProcessError`). */
export class CalledProcessError extends Error {
    readonly returnCode: number | null;
    readonly output: string;

    constructor(command: readonly string[], returnCode: number | null, output: string) {
        super(`Command ${JSON.stringify(command)} returned non-zero exit status ${returnCode ?? 'null'}.`);
        this.name = 'CalledProcessError';
        this.returnCode = returnCode;
        this.output = output;
    }
}

function formatCommand(command: readonly string[]): string {
    return command.map(part => (part.includes(' ') || part === '' ? `"${part}"` : part)).join(' ');
}

/**
 * Run the given command and return its output (stdout and stderr) if the command was successful,
 * else log the output and throw.
 *
 * @param command The command to run, followed by its arguments.
 * @returns The command's output if the command exited successful.
 * @throws CalledProcessError If the command did not exit successful.
 */
export function runCommand(...command: [string, ...string[]]): string {
    const [file, ...args] = command;

    const process = spawnSync(file, args, {
        stdio: ['inherit', 'pipe', 'pipe'],
        encoding: 'utf8',
        maxBuffer: Infinity
    });

    if (process.error !== undefined) {
        throw process.error;
    }

    // Python reads stdout and stderr from one pipe. The order of the two does not matter for the callers.
    const output = process.stdout + process.stderr;
    const outputLog = output.trim() !== '' ? `\n${output}` : '';

    if (process.status !== 0) {
        logger.error(
            'log_command',
            `Process exited unsuccessful with exit code ${process.status ?? 'null'}:\n` +
                `Command: ${formatCommand(command)}${outputLog}`
        );
        throw new CalledProcessError(command, process.status, output);
    }

    logger.debug(
        'log_command',
        `Process exited successful with exit code ${process.status}:\nCommand: ${formatCommand(command)}${outputLog}`
    );

    return output;
}
