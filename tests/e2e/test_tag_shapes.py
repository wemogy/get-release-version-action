"""
Pin which of the existing tags is the current version, for tags of unusual shapes.

Every scenario creates the given tags on one commit, optionally adds a commit and runs the action once without
creating a tag. The expectations are what the action does today. The cases that look odd are marked with ``ODD``.
"""
# pylint: disable=duplicate-code,unused-import,redefined-outer-name
import pytest
from assertpy import assert_that

from test_utils import ActionInputs, CommitMessages, logging, TestRepo, repo, run_action, run_action_cli

FEAT = CommitMessages.FEATURE
NO_COMMIT = None

PLAIN = ActionInputs(create_tag=False)
"""A channel without suffix that bumps the version."""

HOTFIX = ActionInputs(create_tag=False, only_bump_suffix=True)
"""A channel without suffix that only bumps the bumping suffix."""

PRE = ActionInputs(create_tag=False, suffix='pre')
"""The first channel of a pre / beta / prod pipeline: bumps the version."""

BETA = ActionInputs(create_tag=False, suffix='beta', reference_version_suffix='pre', only_bump_suffix=True)
"""The second channel of a pre / beta / prod pipeline: takes the version of ``pre``."""

PROD = ActionInputs(create_tag=False, reference_version_suffix='beta', only_bump_suffix=True)
"""The third channel of a pre / beta / prod pipeline: takes the version of ``beta``."""

ALL_CHANNELS = ('v1.2.3-pre', 'v1.2.3-beta', 'v1.2.3-beta-hotfix.1', 'v1.2.3')
"""The tags of a pre / beta / prod pipeline after a release and a hotfix that only reached ``beta``."""


def _arrange(repo: TestRepo, tags: tuple[str, ...], commit: str | None) -> None:
    """Create the tags (lightweight) on one commit and add another commit with the given message, if any."""
    tagged_commit = repo.commit(CommitMessages.CHORE)

    for tag in tags:
        repo.repo.create_tag(tag, ref=tagged_commit.hexsha)

    if commit is not None:
        repo.commit(commit)


@pytest.mark.parametrize(('tags', 'inputs', 'commit', 'expected'), [
    # --- Tags without the prefix are ignored
    pytest.param(('1.2.3',), PLAIN, FEAT, ('', 'v0.1.0', True), id='tag without the prefix'),
    pytest.param(('v1.2.3', '2.0.0'), PLAIN, FEAT, ('v1.2.3', 'v1.3.0', True), id='higher tag without the prefix'),
    pytest.param(('V1.2.3',), PLAIN, FEAT, ('', 'v0.1.0', True), id='prefix in another case'),
    pytest.param(('version-1.2.3',), PLAIN, FEAT, ('', 'v0.1.0', True), id='tag with a longer prefix'),
    pytest.param(
        ('1.2.3',), ActionInputs(create_tag=False, prefix=''), FEAT, ('1.2.3', '1.3.0', True), id='empty prefix'
    ),

    # --- Tags that name no version are ignored, as long as there is a version tag (see test_unusable_tags)
    pytest.param(('latest',), PLAIN, FEAT, ('', 'v0.1.0', True), id='latest'),
    pytest.param(('v1', 'v1.2', 'latest', 'v0.3.0'), PLAIN, FEAT, ('v0.3.0', 'v0.4.0', True), id='v1 and v1.2'),

    # --- Versions are ordered by their numbers, not as text
    pytest.param(('v1.2.3', 'v1.10.0', 'v1.9.0'), PLAIN, FEAT, ('v1.10.0', 'v1.11.0', True), id='minor 10 > 9'),
    pytest.param(('v10.0.0', 'v9.9.9'), PLAIN, FEAT, ('v10.0.0', 'v10.1.0', True), id='major 10 > 9'),
    pytest.param(('v0.0.0',), PLAIN, FEAT, ('v0.0.0', 'v0.1.0', True), id='v0.0.0 is a version'),
    pytest.param(('v0.0.0',), PLAIN, NO_COMMIT, ('v0.0.0', 'v0.0.0', False), id='v0.0.0 without commits'),

    # --- Build metadata
    pytest.param(('v1.2.3+build.5',), PLAIN, FEAT, ('v1.2.3+build.5', 'v1.3.0', True), id='build metadata'),
    pytest.param(
        ('v1.2.3+build.5',), PLAIN, NO_COMMIT, ('v1.2.3+build.5', 'v1.2.3+build.5', False),
        id='build metadata without commits'
    ),
    pytest.param(
        ('v1.2.3+build.5',), HOTFIX, FEAT, ('v1.2.3+build.5', 'v1.2.3-hotfix.1', True), id='build metadata, hotfix'
    ),
    # ODD: a dash in the build metadata makes the tag look like a tag with a suffix
    pytest.param(('v1.2.3+build-5',), PLAIN, FEAT, ('', 'v0.1.0', True), id='build metadata with a dash'),

    # --- Tags of other channels are ignored
    pytest.param(('v1.2.3-pre',), PLAIN, FEAT, ('', 'v0.1.0', True), id='plain channel, only a pre tag'),
    pytest.param(('v1.2.2-rc.1',), PLAIN, FEAT, ('', 'v0.1.0', True), id='plain channel, only a rc tag'),
    pytest.param(('v1.0.0',), PRE, FEAT, ('', 'v0.1.0-pre', True), id='pre channel, only a plain tag'),
    pytest.param(ALL_CHANNELS, PLAIN, FEAT, ('v1.2.3', 'v1.3.0', True), id='all channels, plain'),
    pytest.param(ALL_CHANNELS, PRE, FEAT, ('v1.2.3-pre', 'v1.3.0-pre', True), id='all channels, pre'),
    pytest.param(
        ALL_CHANNELS, BETA, FEAT, ('v1.2.3-beta-hotfix.1', 'v1.2.3-beta-hotfix.2', True), id='all channels, beta'
    ),
    pytest.param(ALL_CHANNELS, PROD, FEAT, ('v1.2.3', 'v1.2.3-hotfix.1', True), id='all channels, prod'),
    pytest.param(
        ALL_CHANNELS, ActionInputs(create_tag=False, suffix='beta'), FEAT,
        ('v1.2.3-beta-hotfix.1', 'v1.3.0-beta', True),
        id='all channels, beta as a channel that bumps the version'
    ),
    pytest.param(
        (*ALL_CHANNELS, 'v1.3.0-pre'), BETA, NO_COMMIT, ('v1.2.3-beta-hotfix.1', 'v1.3.0-beta', True),
        id='all channels, beta takes the next version of pre'
    ),
    pytest.param(
        (*ALL_CHANNELS, 'v1.2.3-hotfix.2'), PROD, FEAT, ('v1.2.3-hotfix.2', 'v1.2.3-hotfix.3', True),
        id='all channels, prod with a hotfix'
    ),

    # --- The bumping suffix
    pytest.param(
        ('v1.2.2', 'v1.2.2-hotfix.3'), PLAIN, FEAT, ('v1.2.2-hotfix.3', 'v1.3.0', True), id='version after a hotfix'
    ),
    pytest.param(
        ('v1.2.2', 'v1.2.2-hotfix.3'), HOTFIX, FEAT, ('v1.2.2-hotfix.3', 'v1.2.2-hotfix.4', True),
        id='hotfix after a hotfix'
    ),
    pytest.param(
        ('v1.2.2-hotfix.10', 'v1.2.2-hotfix.9'), HOTFIX, FEAT, ('v1.2.2-hotfix.10', 'v1.2.2-hotfix.11', True),
        id='hotfix 10 > 9'
    ),
    pytest.param(
        ('v1.2.2-hotfix.3', 'v1.3.0'), HOTFIX, FEAT, ('v1.3.0', 'v1.3.0-hotfix.1', True),
        id='hotfix of a lower version'
    ),
    pytest.param(
        ('v1.2.3', 'v1.2.3-hf.1'), ActionInputs(create_tag=False, only_bump_suffix=True, bumping_suffix='hf'), FEAT,
        ('v1.2.3-hf.1', 'v1.2.3-hf.2', True),
        id='another bumping suffix'
    ),
    pytest.param(
        ('v1.2.3', 'v1.2.3-hotfix.1'), ActionInputs(create_tag=False, only_bump_suffix=True, bumping_suffix='hf'),
        FEAT, ('v1.2.3', 'v1.2.3-hf.1', True),
        id='tag with a bumping suffix that is not the current one'
    ),
    # ODD: the bumping suffix only has to be somewhere in the name of the tag
    pytest.param(
        ('v1.2.2-hotfixes.1',), PLAIN, FEAT, ('v1.2.2-hotfixes.1', 'v1.3.0', True),
        id='suffix that contains the bumping suffix'
    ),

    # Not pinned (bug): a bumping suffix without a number (``v1.2.2-hotfix``) on a channel that only bumps the
    # suffix. With the semver package of the lock file (3.0.2) the action never exits: the computed tag is the
    # existing one and the collision loop cannot count on from a suffix without a number.

    # --- ODD: the suffix only has to be somewhere in the name of the tag
    pytest.param(
        ('v1.2.3-beta-pre',), PRE, FEAT, ('v1.2.3-beta-pre', 'v1.3.0-pre', True), id='suffix after another suffix'
    ),
    pytest.param(
        ('pre-1.2.3',), ActionInputs(create_tag=False, prefix='pre-', suffix='pre'), FEAT,
        ('pre-1.2.3', 'pre-1.3.0-pre', True),
        id='suffix found in the prefix'
    ),

    # --- ODD (suspected bug): a prefix with a dash. The tags are sorted out by their number of dashes,
    # which includes the dashes of the prefix, so a channel without suffix never finds its current version.
    pytest.param(
        ('app-v1.2.3',), ActionInputs(create_tag=False, prefix='app-v'), FEAT, ('', 'app-v0.1.0', True),
        id='prefix with a dash, plain'
    ),
    pytest.param(
        ('app-v1.2.3', 'app-v1.2.3-hotfix.1'), ActionInputs(create_tag=False, prefix='app-v', only_bump_suffix=True),
        FEAT, ('', 'app-v0.0.0-hotfix.1', True),
        id='prefix with a dash, hotfix'
    ),
    # ... a channel with a suffix does
    pytest.param(
        ('app-v1.2.3-pre',), ActionInputs(create_tag=False, prefix='app-v', suffix='pre'), FEAT,
        ('app-v1.2.3-pre', 'app-v1.3.0-pre', True),
        id='prefix with a dash, pre'
    ),

    # --- ODD (suspected bug): a version is taken for "no version yet" when its name contains "0.0.0".
    # Taking v10.0.0-pre over to beta reports no new version, taking v1.0.0-pre over does.
    pytest.param(('v1.0.0-pre',), BETA, NO_COMMIT, ('', 'v1.0.0-beta', True), id='take over v1.0.0-pre'),
    pytest.param(('v10.0.0-pre',), BETA, NO_COMMIT, ('', 'v10.0.0-beta', False), id='take over v10.0.0-pre')
])
def test_current_version(
        repo: TestRepo,
        tags: tuple[str, ...],
        inputs: ActionInputs,
        commit: str | None,
        expected: tuple[str, str, bool]
) -> None:
    """
    Test Case: Run the action in a repository with the given tags.

    :param expected: The outputs ``previous-version-name``, ``version-name`` and ``tag-created``.
    """
    # Arrange
    _arrange(repo, tags, commit)
    previous_version_name, version_name, tag_created = expected

    # Act
    actual_output = run_action(inputs)

    # Assert
    assert_that(actual_output.previous_version_name).is_equal_to(previous_version_name)
    assert_that(actual_output.version_name).is_equal_to(version_name)
    assert_that(actual_output.tag_created).is_equal_to(tag_created)

    # The outputs without the prefix
    assert_that(actual_output.previous_version).is_equal_to(previous_version_name.removeprefix(inputs.prefix))
    assert_that(actual_output.version).is_equal_to(version_name.removeprefix(inputs.prefix))


@pytest.mark.parametrize(('tags', 'inputs', 'commit'), [
    # A tag that starts with the prefix, has no suffix and is no version
    pytest.param(('v1',), PLAIN, FEAT, id='v1'),
    pytest.param(('v1',), PLAIN, NO_COMMIT, id='v1 without commits'),
    pytest.param(('v1.2',), PLAIN, FEAT, id='v1.2'),
    pytest.param(('v1.2.3.4',), PLAIN, FEAT, id='v1.2.3.4'),
    pytest.param(('v01.2.3',), PLAIN, FEAT, id='leading zero'),
    pytest.param(('vv1.2.3',), PLAIN, FEAT, id='prefix twice'),
    pytest.param(('vnext',), PLAIN, FEAT, id='a word that starts with the prefix'),
    pytest.param(('latest',), ActionInputs(create_tag=False, prefix=''), FEAT, id='latest with an empty prefix'),
    pytest.param(('v1.2.3',), ActionInputs(create_tag=False, prefix=''), FEAT, id='v1.2.3 with an empty prefix'),
    # A suffix that starts with the suffix of the channel
    pytest.param(('v1.2.3-prerelease',), PRE, FEAT, id='suffix that starts with the suffix')
])
def test_unusable_tags(repo: TestRepo, tags: tuple[str, ...], inputs: ActionInputs, commit: str | None) -> None:
    """
    Test Case: The only tag that passes for the current version cannot be parsed as a version.

    ODD (suspected bug): the action fails instead of ignoring the tag. As soon as there is a tag with a
    version, such tags are sorted behind it and do no harm (see ``v1 and v1.2`` in ``test_current_version``).
    """
    # Arrange
    _arrange(repo, tags, commit)

    # Act
    result = run_action_cli(*inputs.to_cli_arguments())

    # Assert
    assert_that(result.exit_code).is_equal_to(1)
    assert_that(result.github_output).is_equal_to('')
