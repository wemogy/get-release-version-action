"""Get the next version based on conventional commits and semantic versioning."""
import logging
import re
from datetime import datetime

import git
from semantic_release import LevelBump, ParseError
from semantic_release.commit_parser import AngularCommitParser, AngularParserOptions
from semver import Version

from ..models import GetNextVersionOutput, Inputs

logger = logging.getLogger('wemogy.get-release-version-action.semantic')

__all__ = [
    'get_next_version'
]


# Build metadata (``+build.1``) is accepted and ignored: it does not take part in the order of versions.
_VERSION_PATTERN = re.compile(r'^(\d+)\.(\d+)\.(\d+)(?:-([^+]+))?(?:\+.*)?$')

VersionSortKey = tuple[tuple[int, int, int], int, datetime]


def get_version_sort_key(tag: git.TagReference, prefix: str, bumping_suffix: str) -> VersionSortKey:
    """
    Get the key that orders the tags of a repository by the version they name.

    The key is ``(major, minor, patch)``, then the number of the bumping suffix (``v1.2.3-hotfix.2`` is newer
    than ``v1.2.3``) and only then the date of the commit the tag points at. Tags that name no version get the
    lowest key.

    The commit date alone is not a usable order: a tag that was created by hand, or by another tool, can point
    at an older commit than the tag of a lower version. Ordered by date, that lower version becomes the current
    one and the next release is numbered below a version that already exists.
    """
    commit_date = tag.commit.committed_datetime
    match = _VERSION_PATTERN.match(tag.name.removeprefix(prefix))

    if match is None:
        return (-1, -1, -1), -1, commit_date

    core = (int(match.group(1)), int(match.group(2)), int(match.group(3)))
    bump_match = re.search(rf'(?:^|-){re.escape(bumping_suffix)}\.(\d+)$', match.group(4) or '')

    return core, int(bump_match.group(1)) if bump_match else 0, commit_date


def get_tags_sorted_by_version(repo: git.Repo, prefix: str, bumping_suffix: str) -> list[git.TagReference]:
    """Get all tags of a repo, from the highest version to the lowest (see :func:`get_version_sort_key`)."""
    return sorted(
        repo.tags,
        key=lambda tag: get_version_sort_key(tag, prefix, bumping_suffix),
        reverse=True
    )


def get_current_version(
        repo: git.Repo,
        prefix: str,
        suffix: str | None,
        bumping_suffix: str,
        reference_version_suffix: str | None
) -> git.TagReference | None:
    """
    Get the current version (= the git tag with the highest version that matches the versioning schema).
    If there are no tags, return ``None``.
    """
    for tag in get_tags_sorted_by_version(repo, prefix, bumping_suffix):
        if not tag.name.startswith(prefix):
            continue

        if reference_version_suffix is None:
            if suffix is None:
                dash_count = tag.name.count('-')

                if bumping_suffix in tag.name and dash_count == 1:
                    logger.debug(
                        'Found tag %s (%s) with prefix "%s" and suffix "%s"',
                        tag.name, tag.commit.hexsha, prefix, suffix
                    )
                    return tag

                if dash_count == 0:
                    logger.debug(
                        'Found tag %s (%s) with prefix "%s" and suffix "%s"',
                        tag.name, tag.commit.hexsha, prefix, suffix
                    )
                    return tag
                continue

            if suffix in tag.name:
                logger.debug(
                    'Found tag %s (%s) with prefix "%s" and suffix "%s"',
                    tag.name, tag.commit.hexsha, prefix, suffix
                )
                return tag

            continue

        # Check if the not bumped version has the reference version suffix
        if tag.name.endswith(reference_version_suffix):
            logger.debug(
                'Found tag %s (%s) with prefix "%s" and suffix "%s"',
                tag.name, tag.commit.hexsha, prefix, reference_version_suffix
            )
            return tag

        # Check if the bumped version has the current suffix
        if suffix is None:
            dash_count = tag.name.count('-')
            if dash_count != 1:
                continue

            if f'-{bumping_suffix}' in tag.name:
                logger.debug(
                    'Found tag %s (%s) with prefix "%s" and suffix "%s"',
                    tag.name, tag.commit.hexsha, prefix, suffix
                )
                return tag

            continue

        if f'{suffix}-{bumping_suffix}' in tag.name:
            logger.debug(
                'Found tag %s (%s) with prefix "%s" and suffix "%s"',
                tag.name, tag.commit.hexsha, prefix, suffix
            )
            return tag

    logger.debug(
        'Found no tags that have the prefix "%s" and suffix "%s" / "%s"',
        prefix, suffix, reference_version_suffix
    )
    return None


def get_new_commits(
        repo: git.Repo,
        reference_tag: git.TagReference | None,
        channel_tag: git.TagReference | None = None
) -> list[git.Commit]:
    """
    Get all commits that are reachable from ``HEAD`` but not from the given tags.

    The range is resolved by ancestry (``git rev-list HEAD ^<reference_tag> ^<channel_tag>``) instead of by
    commit date. A branch that stays open across another release has commits that are older than the newer
    tag, so a date-ordered walk reaches the tag first and never sees them (see issue #86).

    :param reference_tag: The version the next version is calculated from (may live on another channel).
        Commits reachable from it are already released and are excluded.
    :param channel_tag: The latest version on the current channel. Commits reachable from it are already
        released on this channel (e.g. cherry-picked hotfixes) and must not be counted again, even though
        they are not reachable from ``reference_tag``.
    """
    exclude = [
        tag.commit.hexsha
        for tag in (reference_tag, channel_tag)
        if tag is not None
    ]

    try:
        rev_list_args = [repo.head.commit.hexsha, *(f'^{sha}' for sha in exclude)]
        output = repo.git.rev_list(*rev_list_args)
    except ValueError as exc:
        # Raised by GitPython when HEAD has no commit (e.g. an empty repository).
        logger.warning('No commits found: %s', exc)
        return []

    new_commits = [repo.commit(sha) for sha in output.split()]

    if not exclude:
        logger.debug('No current version tag, analysing all %d commit(s) of the history', len(new_commits))
    else:
        logger.debug(
            'Found %d commit(s) that are not reachable from already released tags (%s)',
            len(new_commits), ', '.join(exclude)
        )

    for commit in new_commits:
        logger.debug('Commit %s will be analysed', commit.hexsha)

    return new_commits


def analyze_commits(
        repo: git.Repo,
        reference_version_tag: git.TagReference | None,
        current_version: str | None,
        channel_version_tag: git.TagReference | None = None
) -> tuple[str, bool]:
    """Determine the next version."""
    # 1. Collect all commits that are reachable from HEAD but not from an already released tag
    new_commits = get_new_commits(repo, reference_version_tag, channel_version_tag)

    # 2. Apply conventional commits to the list
    commit_parser = AngularCommitParser(AngularParserOptions())
    parsing_results = [commit_parser.parse(commit) for commit in new_commits]

    # 3. Check if the list contains major, minor or patch
    # Reduce the parsing results to an integer: 0 = chore / unknown, 1 = patch, 2 = minor, 3 = major
    commit_bumps = [
        0 if isinstance(result, ParseError) else
        3 if result.bump == LevelBump.MAJOR else
        2 if result.bump == LevelBump.MINOR else
        1 if result.bump == LevelBump.PATCH else
        0
        for result in parsing_results
    ]

    # The maximum of the numbers in commit_bumps is the version needed to be bumped
    version_to_bump = max(commit_bumps, default=0)
    logger.debug(
        'Version to bump is %s (0 = chore / unknown, 1 = patch, 2 = minor, 3 = major)',
        version_to_bump
    )

    # 4. Bump the version
    current_version_obj = Version.parse(current_version or '0.0.0')

    if version_to_bump == 1:
        return str(current_version_obj.bump_patch()), True
    if version_to_bump == 2:
        return str(current_version_obj.bump_minor()), True
    if version_to_bump == 3:
        return str(current_version_obj.bump_major()), True

    return current_version or '0.0.0', False


def get_next_version(inputs: Inputs, repo: git.Repo) -> GetNextVersionOutput:
    """
    Get the next version based on conventional commits and semantic versioning.

    :returns: A tuple of the current version name, the next version and if the version was bumped.
    """
    # The reference version is the latest version, possibly on another branch / channel.
    # It is used to get the next version.
    reference_version_tag = get_current_version(
        repo,
        inputs.prefix,
        inputs.suffix,
        inputs.bumping_suffix,
        inputs.reference_version_suffix
    )

    # The current version is the latest version on this branch / channel.
    # It is the version in the previous-version action output.
    current_version_tag = get_current_version(
        repo,
        inputs.prefix,
        inputs.suffix,
        inputs.bumping_suffix,
        None
    )

    current_version_tag_name = current_version_tag.name if current_version_tag is not None else None

    # Remove the prefix and suffix from the reference version
    if reference_version_tag is None:
        reference_version: str | None = None
    else:
        reference_version = reference_version_tag.name.removeprefix(inputs.prefix)

        if inputs.reference_version_suffix is not None:
            reference_version = reference_version.replace(f'-{inputs.reference_version_suffix}', '', 1)

        if inputs.suffix is not None:
            reference_version = reference_version.replace(f'-{inputs.suffix}', '', 1)

    next_version, version_bumped = analyze_commits(
        repo, reference_version_tag, reference_version, current_version_tag
    )

    # No change that requires a semantic version increase
    if not version_bumped:
        logger.info('No changes detected, version stays the same.')
        return (
            current_version_tag_name,
            next_version,
            version_bumped
        )

    # Hotfix
    if inputs.only_bump_suffix:
        logger.info('Only the suffix will be incremented.')
        return (
            current_version_tag_name,
            str(Version.parse(reference_version or '0.0.0').bump_prerelease(inputs.bumping_suffix)),
            version_bumped
        )

    # Example case: New Release
    logger.info('Semantic Version will be incremented.')
    return (
        current_version_tag_name,
        next_version,
        version_bumped
    )
