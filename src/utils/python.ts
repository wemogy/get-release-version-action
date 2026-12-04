/**
 * The pieces of Python's string handling that the action relies on.
 *
 * The action is a port of a Python implementation and has to behave the same, also for unusual input. Python and
 * JavaScript disagree in the details (what is whitespace, what is a digit, how strings are ordered), so those
 * details are spelled out here instead of using the nearest JavaScript built-in.
 */

/**
 * The characters that are whitespace for Python (`str.isspace()`, `str.strip()` and `\s` in a `str` pattern),
 * as the content of a regular expression character class.
 *
 * JavaScript's `\s` and `String.prototype.trim()` differ: they include U+FEFF and exclude U+001C..U+001F and U+0085.
 */
export const PYTHON_WHITESPACE_CLASS =
    '\\t\\n\\x0b\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';

const STRIP_PATTERN = new RegExp(`^[${PYTHON_WHITESPACE_CLASS}]+|[${PYTHON_WHITESPACE_CLASS}]+$`, 'g');

/** Python's `str.strip()`. */
export function strip(value: string): string {
    return value.replace(STRIP_PATTERN, '');
}

/** Python's `str.removeprefix()`. */
export function removePrefix(value: string, prefix: string): string {
    return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

/** Python's `str.replace(search, replacement, 1)`: replace the first occurrence only. */
export function replaceFirst(value: string, search: string, replacement: string): string {
    const index = value.indexOf(search);

    if (index === -1) {
        return value;
    }

    return value.slice(0, index) + replacement + value.slice(index + search.length);
}

/** Python's `str.count()` for a non-empty `search`: the number of non-overlapping occurrences. */
export function count(value: string, search: string): number {
    let occurrences = 0;
    let index = value.indexOf(search);

    while (index !== -1) {
        occurrences += 1;
        index = value.indexOf(search, index + search.length);
    }

    return occurrences;
}

/**
 * Compare two strings like Python does: by code point.
 *
 * JavaScript compares UTF-16 code units, which orders the characters above U+FFFF before U+E000..U+FFFF.
 */
export function compareStrings(a: string, b: string): number {
    const aIterator = a[Symbol.iterator]();
    const bIterator = b[Symbol.iterator]();

    for (;;) {
        const aNext = aIterator.next();
        const bNext = bIterator.next();

        if (aNext.done === true || bNext.done === true) {
            return (aNext.done === true ? 0 : 1) - (bNext.done === true ? 0 : 1);
        }

        const difference = (aNext.value.codePointAt(0) ?? 0) - (bNext.value.codePointAt(0) ?? 0);

        if (difference !== 0) {
            return difference;
        }
    }
}

const DECIMAL_DIGIT = /^\p{Nd}$/u;

/** Whether the character is a decimal digit for Python (`\d` in a `str` pattern): Unicode category `Nd`. */
export function isDigit(character: string): boolean {
    return DECIMAL_DIGIT.test(character);
}

/**
 * The value of a decimal digit of any script.
 *
 * Unicode encodes the decimal digits of a script as a contiguous run from zero to nine, so the value is the
 * distance to the start of the run.
 */
function digitValue(character: string): bigint {
    const codePoint = character.codePointAt(0) ?? 0;

    if (codePoint >= 0x30 && codePoint <= 0x39) {
        return BigInt(codePoint - 0x30);
    }

    let start = codePoint;

    while (start > 0 && isDigit(String.fromCodePoint(start - 1))) {
        start -= 1;
    }

    return BigInt((codePoint - start) % 10);
}

/**
 * Python's `int()` for a string of decimal digits (as matched by `\d+`): digits of every script count and the
 * result has no upper limit.
 */
export function parseInteger(digits: string): bigint {
    let value = 0n;

    for (const character of digits) {
        value = value * 10n + digitValue(character);
    }

    return value;
}

/** Compare two integers for sorting. */
export function compareIntegers(a: bigint, b: bigint): number {
    return a < b ? -1 : a > b ? 1 : 0;
}
