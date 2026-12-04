/** The main entrypoint for the GitHub action. */
import { parseInputs, type RawInputs } from '../models/inputs';
import { toGithubOutput } from '../models/outputs';
import { ArgumentParser, type OptionDefinition } from '../utils/argument-parser';
import { logGithubOutput, writeGithubOutput } from '../utils/github-output';
import { setupLogging } from '../utils/logger';
import { mainAlgorithm } from './main-algorithm';

/** The inputs of the action (see `action.yaml`): the command line argument and the name of the property. */
const INPUTS = [
    ['--prefix', 'prefix', 'v', 'The prefix that should be prepended to the version.'],
    ['--suffix', 'suffix', 'NONE', 'The suffix that should be appended to the version (e.g. `beta`).'],
    [
        '--reference-version-suffix',
        'reference_version_suffix',
        'NONE',
        'The suffix that should be replaced with the value in `suffix`.'
    ],
    [
        '--bumping-suffix',
        'bumping_suffix',
        'hotfix',
        'The suffix to append to the version (or increment if it already exists) if `only-bump-suffix` is `true`.'
    ],
    [
        '--only-bump-suffix',
        'only_bump_suffix',
        'false',
        'Bump the `bumping-suffix` instead of the version if changes were detected.'
    ],
    ['--create-tag', 'create_tag', 'true', 'Create a git tag for the version and push it if a remote is configured.'],
    [
        '--git-username',
        'git_username',
        'NONE',
        'The username for creating the (annotated) git tag. Use `NONE` for no username.'
    ],
    [
        '--git-email',
        'git_email',
        'NONE',
        'The email address for creating the (annotated) git tag. Use `NONE` for no email address.'
    ],
    ['--mode', 'mode', 'semantic', 'The mode to use for determining the next version.']
] as const satisfies readonly (readonly [string, keyof RawInputs, string, string])[];

const OPTION_DEFINITIONS: readonly OptionDefinition[] = [
    {
        optionStrings: ['-h', '--help'],
        option: { kind: 'help', dest: 'help', help: 'show this help message and exit' }
    },
    {
        optionStrings: ['-v', '--verbose'],
        option: { kind: 'flag', dest: 'verbose', help: 'Print debug messages to stdout.' }
    },
    ...INPUTS.map(
        ([optionString, dest, defaultValue, help]): OptionDefinition => ({
            optionStrings: [optionString],
            option: {
                kind: 'value',
                dest,
                defaultValue,
                help,
                ...(dest === 'mode' ? { choices: ['semantic', 'hash-based'] } : {})
            }
        })
    )
];

/**
 * Get the inputs that GitHub passes to a JavaScript action as command line arguments.
 *
 * GitHub sets one environment variable per input of `action.yaml`: `INPUT_` followed by the name of the input in
 * upper case (`INPUT_REFERENCE-VERSION-SUFFIX`). They are converted to the `--name value` arguments that the
 * container action got from `action.yaml`, so that both ways of starting the action go through the same argument
 * parser and a value is accepted or rejected like before (a value that starts with a dash is still rejected).
 * Unlike `@actions/core`, the values are not trimmed: the container action got them as they are.
 */
export function getArgumentsFromEnvironment(env: NodeJS.ProcessEnv): string[] {
    const args: string[] = [];

    for (const [optionString] of INPUTS) {
        const value = env[`INPUT_${optionString.slice(2).toUpperCase()}`];

        if (value !== undefined) {
            args.push(optionString, value);
        }
    }

    return args;
}

/**
 * The main entrypoint for the GitHub action.
 *
 * @param args The command line arguments. They win over the inputs in the environment.
 * @param env The environment variables of the process.
 * @throws ArgumentParserExit For `--help` and for arguments that are rejected.
 */
export function cliEntrypoint(args: readonly string[], env: NodeJS.ProcessEnv): void {
    const parser = new ArgumentParser(
        'get-release-version-action',
        'A GitHub Action to determine the next version by checking the commit history for Conventional ' +
            'Commits with support for hotfix changes.',
        OPTION_DEFINITIONS
    );

    const parsed = parser.parse([...getArgumentsFromEnvironment(env), ...args]);
    const verbose = parsed.flags.has('verbose');
    setupLogging(verbose);

    const outputs = mainAlgorithm(parseInputs(parsed.values as unknown as RawInputs));
    writeGithubOutput(toGithubOutput(outputs));

    if (verbose) {
        logGithubOutput();
    }
}
