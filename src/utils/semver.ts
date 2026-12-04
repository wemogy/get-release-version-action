/**
 * The part of the Python package `semver` (version 3.0.2) that the action uses: `Version.parse`, `bump_major`,
 * `bump_minor`, `bump_patch`, `bump_prerelease` and `str()`.
 *
 * This is a port, not a general semantic versioning library. In particular `bumpPrerelease` keeps the behaviour of
 * semver 3.0.2 (an existing prerelease is incremented whatever the token is, and a prerelease without a number is
 * returned unchanged), which differs from later versions of the package and from the npm package `semver`.
 */
import { isDigit, parseInteger } from './python';

/**
 * `Version._REGEX` of semver 3.0.2. `\d` is Python's (every Unicode decimal digit) and the pattern ends with
 * `\n?$`, because Python's `$` also matches before a trailing newline.
 */
const VERSION_PATTERN = new RegExp(
    '^' +
        '(?<major>0|[1-9]\\p{Nd}*)' +
        '\\.(?<minor>0|[1-9]\\p{Nd}*)' +
        '\\.(?<patch>0|[1-9]\\p{Nd}*)' +
        '(?:-(?<prerelease>' +
        '(?:0|[1-9]\\p{Nd}*|\\p{Nd}*[a-zA-Z-][0-9a-zA-Z-]*)' +
        '(?:\\.(?:0|[1-9]\\p{Nd}*|\\p{Nd}*[a-zA-Z-][0-9a-zA-Z-]*))*' +
        '))?' +
        '(?:\\+(?<build>' +
        '[0-9a-zA-Z-]+' +
        '(?:\\.[0-9a-zA-Z-]+)*' +
        '))?' +
        '\\n?$',
    'u'
);

/** Raised for a string that is no semantic version (Python: `ValueError`). */
export class InvalidVersionError extends Error {
    constructor(version: string) {
        super(`${version} is not valid SemVer string`);
        this.name = 'InvalidVersionError';
    }
}

/**
 * `Version._increment_string` of semver 3.0.2: increment the last sequence of digits in the string.
 * A string without a digit is returned unchanged.
 */
export function incrementString(value: string): string {
    const characters = Array.from(value);
    let end = characters.length;

    while (end > 0 && !isDigit(characters[end - 1] ?? '')) {
        end -= 1;
    }

    if (end === 0) {
        return value;
    }

    let start = end;

    while (start > 0 && isDigit(characters[start - 1] ?? '')) {
        start -= 1;
    }

    const next = (parseInteger(characters.slice(start, end).join('')) + 1n).toString();

    return (
        characters.slice(0, Math.max(end - next.length, start)).join('') + next + characters.slice(end).join('')
    );
}

/** A semantic version. */
export class Version {
    readonly major: bigint;
    readonly minor: bigint;
    readonly patch: bigint;
    readonly prerelease: string | null;
    readonly build: string | null;

    constructor(
        major: bigint,
        minor = 0n,
        patch = 0n,
        prerelease: string | null = null,
        build: string | null = null
    ) {
        this.major = major;
        this.minor = minor;
        this.patch = patch;
        this.prerelease = prerelease;
        this.build = build;
    }

    /**
     * Parse a version string.
     *
     * @throws InvalidVersionError If the string is no semantic version.
     */
    static parse(version: string): Version {
        const groups = VERSION_PATTERN.exec(version)?.groups;

        if (groups === undefined) {
            throw new InvalidVersionError(version);
        }

        return new Version(
            parseInteger(groups.major ?? ''),
            parseInteger(groups.minor ?? ''),
            parseInteger(groups.patch ?? ''),
            groups.prerelease ?? null,
            groups.build ?? null
        );
    }

    /** Raise the major part. Minor and patch become zero, prerelease and build are dropped. */
    bumpMajor(): Version {
        return new Version(this.major + 1n);
    }

    /** Raise the minor part. Patch becomes zero, prerelease and build are dropped. */
    bumpMinor(): Version {
        return new Version(this.major, this.minor + 1n);
    }

    /** Raise the patch part. Prerelease and build are dropped. */
    bumpPatch(): Version {
        return new Version(this.major, this.minor, this.patch + 1n);
    }

    /**
     * Raise the prerelease part. The build is dropped.
     *
     * A version without prerelease gets `<token>.1` (or `1` for an empty token). An existing prerelease is kept
     * and its last number is incremented, whatever the token is. An existing prerelease without a number stays
     * as it is, so the result can equal the version it was called on.
     */
    bumpPrerelease(token: string): Version {
        let prerelease: string;

        if (this.prerelease !== null) {
            prerelease = this.prerelease;
        } else if (token === '') {
            prerelease = '0';
        } else {
            prerelease = `${token}.0`;
        }

        return new Version(this.major, this.minor, this.patch, incrementString(prerelease));
    }

    toString(): string {
        let version = `${this.major}.${this.minor}.${this.patch}`;

        if (this.prerelease !== null && this.prerelease !== '') {
            version += `-${this.prerelease}`;
        }

        if (this.build !== null && this.build !== '') {
            version += `+${this.build}`;
        }

        return version;
    }
}
