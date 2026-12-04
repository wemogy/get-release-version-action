/**
 * Parse the command line arguments of the action like the Python implementation does with `argparse`
 * (`ArgumentParser(allow_abbrev=False)`, Python 3.12).
 *
 * `argparse` decides for every argument whether it is an option or a value before it reads the options from left
 * to right. The details (a value that starts with a dash, `-vv`, `--name=value`, `--`, ...) decide whether the
 * action runs or exits with exit code 2, so they are ported instead of using another argument parser.
 */

/** An option that takes one value (`--name value` or `--name=value`). */
interface ValueOption {
    readonly kind: 'value';
    readonly dest: string;
    readonly defaultValue: string;
    readonly help: string;
    readonly choices?: readonly string[];
}

/** An option that takes no value. */
interface FlagOption {
    readonly kind: 'flag' | 'help';
    readonly dest: string;
    readonly help: string;
}

type Option = ValueOption | FlagOption;

/** The definition of an option together with the option strings that select it (e.g. `-v` and `--verbose`). */
export interface OptionDefinition {
    readonly optionStrings: readonly string[];
    readonly option: Option;
}

/** The parsed arguments: the values by `dest` and the flags that were set. */
export interface ParsedArguments {
    readonly values: Readonly<Record<string, string>>;
    readonly flags: ReadonlySet<string>;
}

/** Raised when the process has to exit instead of running the action: for `--help` (0) and for errors (2). */
export class ArgumentParserExit extends Error {
    readonly exitCode: number;
    readonly isError: boolean;

    constructor(exitCode: number, message: string) {
        super(message);
        this.name = 'ArgumentParserExit';
        this.exitCode = exitCode;
        this.isError = exitCode !== 0;
    }
}

interface OptionTuple {
    readonly option: Option | null;
    readonly optionString: string;
    readonly separator: string | null;
    readonly explicitArgument: string | null;
}

/** `argparse` takes an argument like `-1` or `-.5` for a value, not for an option. */
const NEGATIVE_NUMBER_PATTERN = /^-\p{Nd}+\n?$|^-\p{Nd}*\.\p{Nd}+\n?$/u;

export class ArgumentParser {
    private readonly options = new Map<string, Option>();

    constructor(
        private readonly program: string,
        private readonly description: string,
        private readonly definitions: readonly OptionDefinition[]
    ) {
        for (const definition of definitions) {
            for (const optionString of definition.optionStrings) {
                this.options.set(optionString, definition.option);
            }
        }
    }

    /**
     * Parse the arguments.
     *
     * @throws ArgumentParserExit For `--help` and for arguments that are rejected.
     */
    parse(args: readonly string[]): ParsedArguments {
        const values: Record<string, string> = {};
        const flags = new Set<string>();

        for (const { option } of this.definitions) {
            if (option.kind === 'value') {
                values[option.dest] = option.defaultValue;
            }
        }

        // Find all options and build the pattern of the arguments: "O" for an option, "A" for a value and
        // "-" for "--". Everything after "--" is a value.
        const optionTuples = new Map<number, OptionTuple>();
        const pattern: string[] = [];

        for (const [index, arg] of args.entries()) {
            if (pattern.includes('-')) {
                pattern.push('A');
            } else if (arg === '--') {
                pattern.push('-');
            } else {
                const optionTuple = this.parseOptional(arg);

                if (optionTuple !== null) {
                    optionTuples.set(index, optionTuple);
                }

                pattern.push(optionTuple === null ? 'A' : 'O');
            }
        }

        const extras: string[] = [];

        const takeAction = (option: Option, optionString: string, argumentStrings: readonly string[]): void => {
            if (option.kind !== 'value') {
                if (option.kind === 'help') {
                    throw new ArgumentParserExit(0, this.formatHelp());
                }

                flags.add(option.dest);
                return;
            }

            const value = argumentStrings[0] ?? '';

            if (option.choices !== undefined && !option.choices.includes(value)) {
                const choices = option.choices.map(choice => `'${choice}'`).join(', ');
                this.error(`argument ${optionString}: invalid choice: '${value}' (choose from ${choices})`);
            }

            values[option.dest] = value;
        };

        // Consume the option at the given index together with its value and return the index after them.
        const consumeOptional = (startIndex: number): number => {
            const optionTuple = optionTuples.get(startIndex);

            if (optionTuple === undefined) {
                throw new Error(`No option at index ${startIndex}`);
            }

            let { option, optionString, separator, explicitArgument } = optionTuple;
            const actions: [Option, string, readonly string[]][] = [];
            let stop: number;

            for (;;) {
                // An unknown option
                if (option === null) {
                    extras.push(args[startIndex] ?? '');
                    return startIndex + 1;
                }

                if (explicitArgument !== null) {
                    const argumentCount = option.kind === 'value' ? 1 : 0;

                    // A single-dash option that takes no value: the rest of the argument are more single-dash
                    // options (-vv is -v -v).
                    if (argumentCount === 0 && optionString[1] !== '-' && explicitArgument !== '') {
                        if ((separator !== null && separator !== '') || explicitArgument.startsWith('-')) {
                            this.error(`argument ${optionString}: ignored explicit argument '${explicitArgument}'`);
                        }

                        actions.push([option, optionString, []]);

                        const [firstCharacter = ''] = explicitArgument;
                        const nextOption = this.options.get(`-${firstCharacter}`);

                        if (nextOption === undefined) {
                            extras.push(`-${explicitArgument}`);
                            stop = startIndex + 1;
                            break;
                        }

                        option = nextOption;
                        optionString = `-${firstCharacter}`;
                        explicitArgument = explicitArgument.slice(firstCharacter.length);

                        if (explicitArgument === '') {
                            separator = null;
                            explicitArgument = null;
                        } else if (explicitArgument.startsWith('=')) {
                            separator = '=';
                            explicitArgument = explicitArgument.slice(1);
                        } else {
                            separator = '';
                        }
                    } else if (argumentCount === 1) {
                        stop = startIndex + 1;
                        actions.push([option, optionString, [explicitArgument]]);
                        break;
                    } else {
                        this.error(`argument ${optionString}: ignored explicit argument '${explicitArgument}'`);
                    }
                } else {
                    // Without an explicit argument, the value is the next argument, if that is no option.
                    if (option.kind === 'value') {
                        if (pattern[startIndex + 1] !== 'A') {
                            this.error(`argument ${optionString}: expected one argument`);
                        }

                        stop = startIndex + 2;
                        actions.push([option, optionString, [args[startIndex + 1] ?? '']]);
                    } else {
                        stop = startIndex + 1;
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

        // Consume the options from left to right. The parser has no positional arguments, so every value that
        // does not belong to an option is an extra argument.
        const optionIndices = [...optionTuples.keys()];
        const maxOptionIndex = optionIndices.length > 0 ? Math.max(...optionIndices) : -1;
        let startIndex = 0;

        while (startIndex <= maxOptionIndex) {
            const nextOptionIndex = Math.min(...optionIndices.filter(index => index >= startIndex));

            if (startIndex !== nextOptionIndex) {
                extras.push(...args.slice(startIndex, nextOptionIndex));
                startIndex = nextOptionIndex;
            }

            startIndex = consumeOptional(startIndex);
        }

        extras.push(...args.slice(startIndex));

        if (extras.length > 0) {
            this.error(`unrecognized arguments: ${extras.join(' ')}`);
        }

        return { values, flags };
    }

    /** Decide whether an argument is an option (and which one) or a value (`null`). */
    private parseOptional(arg: string): OptionTuple | null {
        // An empty string and an argument that does not start with a dash are values.
        if (!arg.startsWith('-')) {
            return null;
        }

        const option = this.options.get(arg);

        if (option !== undefined) {
            return { option, optionString: arg, separator: null, explicitArgument: null };
        }

        // A single dash is a value.
        if (arg.length === 1) {
            return null;
        }

        // --name=value
        const separatorIndex = arg.indexOf('=');

        if (separatorIndex !== -1) {
            const optionString = arg.slice(0, separatorIndex);
            const optionBeforeSeparator = this.options.get(optionString);

            if (optionBeforeSeparator !== undefined) {
                return {
                    option: optionBeforeSeparator,
                    optionString,
                    separator: '=',
                    explicitArgument: arg.slice(separatorIndex + 1)
                };
            }
        }

        // A single-dash option can be followed by its argument or by more single-dash options (-vv).
        // Options that start with two dashes are never abbreviated (allow_abbrev=False).
        if (arg[1] !== '-') {
            const optionString = arg.slice(0, 2);
            const shortOption = this.options.get(optionString);

            if (shortOption !== undefined) {
                return { option: shortOption, optionString, separator: '', explicitArgument: arg.slice(2) };
            }
        }

        // Something that looks like a negative number or contains a space is a value.
        if (NEGATIVE_NUMBER_PATTERN.test(arg) || arg.includes(' ')) {
            return null;
        }

        // An option that does not exist
        return { option: null, optionString: arg, separator: null, explicitArgument: null };
    }

    private formatUsage(): string {
        const parts = this.definitions.map(({ optionStrings, option }) => {
            const [optionString = ''] = optionStrings;

            if (option.kind !== 'value') {
                return `[${optionString}]`;
            }

            return `[${optionString} ${option.choices !== undefined ? `{${option.choices.join(',')}}` : option.dest.toUpperCase()}]`;
        });

        return `usage: ${this.program} ${parts.join(' ')}`;
    }

    private formatHelp(): string {
        const lines = this.definitions.map(({ optionStrings, option }) => {
            const metavar =
                option.kind !== 'value'
                    ? ''
                    : ` ${option.choices !== undefined ? `{${option.choices.join(',')}}` : option.dest.toUpperCase()}`;

            return `  ${optionStrings.map(optionString => `${optionString}${metavar}`).join(', ')}\n        ${option.help}`;
        });

        return `${this.formatUsage()}\n\n${this.description}\n\noptions:\n${lines.join('\n')}\n`;
    }

    private error(message: string): never {
        throw new ArgumentParserExit(2, `${this.formatUsage()}\n${this.program}: error: ${message}\n`);
    }
}
