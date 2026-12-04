/**
 * Classify a commit message like the `AngularCommitParser` of the Python package `python-semantic-release`
 * (version 9.5.0) with its default `AngularParserOptions`.
 *
 * Only the level of the version bump is ported, the rest of the parse result is not used by the action.
 */
import { PYTHON_WHITESPACE_CLASS, strip } from './python';

/** The version bump a commit asks for. The highest level of all commits decides the next version. */
export enum LevelBump {
    /** Unknown or not parseable commit message, or a type that does not release (e.g. `chore`). */
    NO_RELEASE = 0,
    PATCH = 1,
    MINOR = 2,
    MAJOR = 3
}

/** `AngularParserOptions.allowed_tags`, in the order of the Python package (the order decides nothing here). */
const ALLOWED_TAGS = ['build', 'chore', 'ci', 'docs', 'feat', 'fix', 'perf', 'style', 'refactor', 'test'];
const MINOR_TAGS = ['feat'];
const PATCH_TAGS = ['fix', 'perf'];

/**
 * `AngularCommitParser.re_parser`. The Python pattern is matched with `re.match`, so it is anchored at the start
 * of the message only. `(:?\n\n` (an optional colon, most likely meant to be `(?:`) is kept as it is.
 */
const MESSAGE_PATTERN = new RegExp(
    `^(?<type>${ALLOWED_TAGS.join('|')})` +
        '(?:\\((?<scope>[^\\n]+)\\))?' +
        `(?<break>!)?:[${PYTHON_WHITESPACE_CLASS}]+` +
        '(?<subject>[^\\n]+)' +
        '(:?\\n\\n(?<text>[^]+))?'
);

/** `semantic_release.commit_parser.util.breaking_re`, matched at the start of a paragraph. */
const BREAKING_PATTERN = /^BREAKING[ -]CHANGE:/;

/**
 * `semantic_release.commit_parser.util.parse_paragraphs`: split a text into paragraphs, with single line breaks
 * collapsed into spaces. Carriage returns are removed first, empty paragraphs are dropped.
 */
export function parseParagraphs(text: string): string[] {
    return text
        .replaceAll('\r', '')
        .split('\n\n')
        .map(paragraph => strip(paragraph.replaceAll('\n', ' ')))
        .filter(paragraph => paragraph !== '');
}

/** Get the version bump that the commit with the given message asks for. */
export function parseCommitMessage(message: string): LevelBump {
    const groups = MESSAGE_PATTERN.exec(message)?.groups;

    if (groups === undefined) {
        // Unable to parse the commit message (Python: ParseError).
        return LevelBump.NO_RELEASE;
    }

    const paragraphs = groups.text !== undefined && groups.text !== '' ? parseParagraphs(groups.text) : [];
    const isBreaking = groups.break !== undefined || paragraphs.some(paragraph => BREAKING_PATTERN.test(paragraph));
    const type = groups.type ?? '';

    if (isBreaking) {
        return LevelBump.MAJOR;
    }

    if (MINOR_TAGS.includes(type)) {
        return LevelBump.MINOR;
    }

    if (PATCH_TAGS.includes(type)) {
        return LevelBump.PATCH;
    }

    return LevelBump.NO_RELEASE;
}
