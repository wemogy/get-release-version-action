/** Logging to stdout, in the format of the Python implementation. */

type Level = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR';

let debugEnabled = false;

/** Set up logging: debug messages are only printed if `debug` is set. */
export function setupLogging(debug: boolean): void {
    debugEnabled = debug;
}

function pad(value: number, length = 2): string {
    return value.toString().padStart(length, '0');
}

function formatTime(date: Date): string {
    return (
        `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
        `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())},${pad(date.getMilliseconds(), 3)}`
    );
}

function write(level: Level, name: string, functionName: string, message: string): void {
    if (level === 'DEBUG' && !debugEnabled) {
        return;
    }

    // The lines after the first one of a multiline message are indented.
    const text = `[${formatTime(new Date())}: ${level} | ${name} - ${functionName}()] ${message}`;
    const [firstLine = '', ...otherLines] = text.split('\n');
    const lines = [firstLine, ...otherLines.map(line => `    ${line}`)];

    process.stdout.write(`${lines.join('\n')}\n`);
}

/** A logger. Every message names the function it comes from, like the Python log format does. */
export interface Logger {
    debug(functionName: string, message: string): void;
    info(functionName: string, message: string): void;
    warning(functionName: string, message: string): void;
    error(functionName: string, message: string): void;
}

/** Get the logger with the given name. */
export function getLogger(name: string): Logger {
    return {
        debug: (functionName, message) => {
            write('DEBUG', name, functionName, message);
        },
        info: (functionName, message) => {
            write('INFO', name, functionName, message);
        },
        warning: (functionName, message) => {
            write('WARNING', name, functionName, message);
        },
        error: (functionName, message) => {
            write('ERROR', name, functionName, message);
        }
    };
}
