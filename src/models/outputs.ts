/** Outputs of the get-release-version-action. */

/** The current version name, the next version and if the version was bumped. */
export type GetNextVersionOutput = [currentVersionName: string | null, nextVersion: string, versionBumped: boolean];

/** Outputs of the get-release-version-action. */
export interface Outputs {
    /** The next version, without the prefix. */
    readonly version: string;

    /** The next version, with the prefix. */
    readonly versionName: string;

    /** The previous version, without the prefix. */
    readonly previousVersion: string;

    /** The previous version, with the prefix. */
    readonly previousVersionName: string;

    /** If any relevant changes got detected and a tag got created (or an already existing tag got reused). */
    readonly tagCreated: boolean;
}

/** Convert the outputs into the GitHub actions output format. */
export function toGithubOutput(outputs: Outputs): string {
    return (
        `version=${outputs.version}\n` +
        `version-name=${outputs.versionName}\n` +
        `previous-version=${outputs.previousVersion}\n` +
        `previous-version-name=${outputs.previousVersionName}\n` +
        `tag-created=${outputs.tagCreated ? 'true' : 'false'}\n`
    );
}
