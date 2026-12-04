/**
 * A GitHub Action to determine the next version by checking the commit history
 * for Conventional Commits with support for hotfix changes.
 *
 * This file is the entry point of the JavaScript action (`action.yaml`, inputs in `INPUT_*` environment
 * variables) and of the command line (`node dist/index.js --prefix v ...`).
 *
 * Exit codes: 0 on success, 2 if the arguments are rejected by the argument parser, 1 for every other error.
 */
import { cliEntrypoint } from './algorithms/cli';
import { ArgumentParserExit } from './utils/argument-parser';

/**
 * The container of the Python implementation trusted the working directory before it ran the action
 * (`git config --global --add safe.directory $PWD` in `entrypoint.sh`), because the checkout belongs to another
 * user there. Do the same when running as an action, but only for the git commands of this process instead of
 * in the git configuration of the user.
 */
function trustWorkingDirectory(env: NodeJS.ProcessEnv): void {
    if (env.GITHUB_ACTIONS !== 'true') {
        return;
    }

    const configCount = Number.parseInt(env.GIT_CONFIG_COUNT ?? '0', 10) || 0;

    env[`GIT_CONFIG_KEY_${configCount}`] = 'safe.directory';
    env[`GIT_CONFIG_VALUE_${configCount}`] = process.cwd();
    env.GIT_CONFIG_COUNT = String(configCount + 1);
}

function main(): number {
    try {
        trustWorkingDirectory(process.env);
        cliEntrypoint(process.argv.slice(2), process.env);
        return 0;
    } catch (error) {
        if (error instanceof ArgumentParserExit) {
            (error.isError ? process.stderr : process.stdout).write(error.message);
            return error.exitCode;
        }

        process.stderr.write(`${error instanceof Error ? (error.stack ?? String(error)) : String(error)}\n`);
        return 1;
    }
}

process.exitCode = main();
