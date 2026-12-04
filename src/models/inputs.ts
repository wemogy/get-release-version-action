/** Inputs of the get-release-version-action. */
import { strip } from '../utils/python';

/** The inputs as they are passed to the action: every value is a string. */
export interface RawInputs {
    readonly prefix: string;
    readonly suffix: string;
    readonly reference_version_suffix: string;
    readonly bumping_suffix: string;
    readonly only_bump_suffix: string;
    readonly create_tag: string;
    readonly git_username: string;
    readonly git_email: string;
    readonly mode: string;
}

/** Inputs of the get-release-version-action. */
export interface Inputs {
    /** The prefix that should be prepended to the version. */
    readonly prefix: string;

    /** The suffix that should be appended to the version (e.g. `beta`). */
    readonly suffix: string | null;

    /** The suffix that should be replaced with the value in `suffix` (e.g. `dev`). */
    readonly referenceVersionSuffix: string | null;

    /** The suffix to append to the version (or increment if it already exists) if `onlyBumpSuffix` is `true`. */
    readonly bumpingSuffix: string;

    /** Bump the `bumpingSuffix` instead of the version if changes were detected. */
    readonly onlyBumpSuffix: boolean;

    /** Create a git tag for the version and push it if a remote is configured. */
    readonly createTag: boolean;

    /** The username for creating the (annotated) git tag. Use `NONE` for no username. */
    readonly gitUsername: string | null;

    /** The email address for creating the (annotated) git tag. Use `NONE` for no email address. */
    readonly gitEmail: string | null;

    /** The mode to use for determining the next version. Possible values: `semantic`, `hash-based`. */
    readonly mode: string;
}

/** Raised for an input that has the wrong type (Python: `TypeError`). */
export class InputTypeError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InputTypeError';
    }
}

function parseBoolean(name: string, rawValue: string): boolean {
    if (rawValue.toLowerCase() === 'true') {
        return true;
    }

    if (rawValue.toLowerCase() === 'false') {
        return false;
    }

    throw new InputTypeError(
        `Expected boolean input "${name}" to be either "true" or "false", but got "${rawValue}".`
    );
}

/**
 * Docker seems to have problems with passing empty strings as arguments.
 * Because of that, a string containing 'NONE' is considered empty / as null.
 */
function parseOptional(rawValue: string): string | null {
    return strip(rawValue) === '' || strip(rawValue) === 'NONE' ? null : rawValue;
}

/** Convert the raw inputs into an inputs object. */
export function parseInputs(raw: RawInputs): Inputs {
    // The inputs are converted in this order, the first one that is wrong is reported.
    return {
        prefix: raw.prefix,
        suffix: parseOptional(raw.suffix),
        referenceVersionSuffix: parseOptional(raw.reference_version_suffix),
        bumpingSuffix: raw.bumping_suffix,
        onlyBumpSuffix: parseBoolean('only_bump_suffix', raw.only_bump_suffix),
        createTag: parseBoolean('create_tag', raw.create_tag),
        gitUsername: parseOptional(raw.git_username),
        gitEmail: parseOptional(raw.git_email),
        mode: raw.mode
    };
}
