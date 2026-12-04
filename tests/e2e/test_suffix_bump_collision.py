"""
Test the collision loop of suffix bumps: when the computed tag already exists, the bumping suffix is counted on
until the name is free.

The current version is the highest version (see ``test_tag_on_older_commit.py``), so the computed tag is free in
the usual pipelines. The loop is reached when an existing tag is not found as the current version: with a dash in
the bumping suffix or in the prefix, or with a version that is taken over into a channel that is already ahead.

The expectations are what the action does today. The cases that look odd are marked with ``ODD``.
"""
# pylint: disable=duplicate-code,unused-import,redefined-outer-name
from assertpy import assert_that

from test_utils import ActionInputs, ActionOutputs, CommitMessages, logging, TestRepo, repo, run_action


def _hotfix_output(version: str, prefix: str = 'v') -> ActionOutputs:
    """The outputs of a run that created ``version`` and found no current version."""
    return ActionOutputs(
        version=version,
        version_name=f'{prefix}{version}',
        previous_version='',
        previous_version_name='',
        tag_created=True
    )


def test_bumping_suffix_with_dash(repo: TestRepo) -> None:
    """
    Test Case: Hotfixes with a bumping suffix that contains a dash (``hot-fix``).

    ODD (suspected bug): a channel without suffix only accepts tags with at most one dash, so the hotfix tags
    are never the current version. Every run counts all commits again, computes ``v0.0.0-hot-fix.1`` and is
    saved by the collision loop, which counts on to the next free name. So the tags are still numbered in order,
    but ``previous-version`` stays empty, and a re-run without new commits creates another tag.
    """
    # Arrange
    inputs = ActionInputs(
        git_username='wemogy IT',
        git_email='it@wemogy.com',
        bumping_suffix='hot-fix',
        only_bump_suffix=True,
        create_tag=True
    )

    # Act
    repo.commit(CommitMessages.FIX)
    first_output = run_action(inputs)

    # One round of the loop
    repo.commit(CommitMessages.FIX)
    second_output = run_action(inputs)

    # Two rounds of the loop
    repo.commit(CommitMessages.FIX)
    third_output = run_action(inputs)

    # Three rounds of the loop, without a new commit
    rerun_output = run_action(inputs)

    # Assert
    assert_that(first_output).is_equal_to(_hotfix_output('0.0.0-hot-fix.1'))
    assert_that(second_output).is_equal_to(_hotfix_output('0.0.0-hot-fix.2'))
    assert_that(third_output).is_equal_to(_hotfix_output('0.0.0-hot-fix.3'))
    assert_that(rerun_output).is_equal_to(_hotfix_output('0.0.0-hot-fix.4'))

    assert_that(repo.get_latest_tag_name()).is_equal_to('v0.0.0-hot-fix.4')
    assert_that(sorted(tag.name for tag in repo.repo.tags)).is_equal_to([
        'v0.0.0-hot-fix.1',
        'v0.0.0-hot-fix.2',
        'v0.0.0-hot-fix.3',
        'v0.0.0-hot-fix.4'
    ])


def test_prefix_with_dash(repo: TestRepo) -> None:
    """
    Test Case: Hotfixes with a prefix that contains a dash (``app-v``).

    ODD (suspected bug): the same as with a dash in the bumping suffix, the dashes of the prefix are counted too.
    """
    # Arrange
    inputs = ActionInputs(
        git_username='wemogy IT',
        git_email='it@wemogy.com',
        prefix='app-v',
        only_bump_suffix=True,
        create_tag=True
    )

    # Act
    repo.commit(CommitMessages.FIX)
    first_output = run_action(inputs)

    repo.commit(CommitMessages.FIX)
    second_output = run_action(inputs)

    rerun_output = run_action(inputs)

    # Assert
    assert_that(first_output).is_equal_to(_hotfix_output('0.0.0-hotfix.1', prefix='app-v'))
    assert_that(second_output).is_equal_to(_hotfix_output('0.0.0-hotfix.2', prefix='app-v'))
    assert_that(rerun_output).is_equal_to(_hotfix_output('0.0.0-hotfix.3', prefix='app-v'))
    assert_that(repo.get_latest_tag_name()).is_equal_to('app-v0.0.0-hotfix.3')


def test_prefix_with_dash_in_a_pipeline(repo: TestRepo) -> None:
    """
    Test Case: A pre / beta / prod pipeline with a prefix that contains a dash, and a re-run on prod.

    ODD (suspected bug): the prod channel does not find its own tag ``app-v0.0.1`` again. The re-run takes
    the version over from beta once more, finds the tag taken and creates a hotfix although nothing changed.
    """
    # Arrange
    inputs_release = ActionInputs(
        git_username='wemogy IT',
        git_email='it@wemogy.com',
        prefix='app-v',
        suffix='pre',
        create_tag=True
    )

    inputs_beta = ActionInputs(
        git_username='wemogy IT',
        git_email='it@wemogy.com',
        prefix='app-v',
        suffix='beta',
        reference_version_suffix='pre',
        only_bump_suffix=True,
        create_tag=True
    )

    inputs_prod = ActionInputs(
        git_username='wemogy IT',
        git_email='it@wemogy.com',
        prefix='app-v',
        reference_version_suffix='beta',
        only_bump_suffix=True,
        create_tag=True
    )

    repo.commit(CommitMessages.FIX)

    # Act
    repo.merge('main', 'release')
    output_release = run_action(inputs_release)

    repo.merge('release', 'release-beta')
    output_beta = run_action(inputs_beta)

    repo.merge('release-beta', 'release-prod')
    output_prod = run_action(inputs_prod)
    output_prod_rerun = run_action(inputs_prod)

    # Assert
    assert_that(output_release.version_name).is_equal_to('app-v0.0.1-pre')
    assert_that(output_beta.version_name).is_equal_to('app-v0.0.1-beta')
    assert_that(output_prod).is_equal_to(_hotfix_output('0.0.1', prefix='app-v'))
    assert_that(output_prod_rerun).is_equal_to(_hotfix_output('0.0.1-hotfix.1', prefix='app-v'))
    assert_that(repo.get_latest_tag_name()).is_equal_to('app-v0.0.1-hotfix.1')


def test_prefix_with_dash_without_suffix_bump(repo: TestRepo) -> None:
    """
    Test Case: Releases with a prefix that contains a dash, on a channel that bumps the version.

    ODD (suspected bug): without ``only-bump-suffix`` there is no collision loop. The current version is not
    found, so the second ``fix:`` computes ``app-v0.0.1`` again. The existing tag on the older commit is reused:
    the action reports the version with ``tag-created`` set, but the new commit gets no tag.
    """
    # Arrange
    inputs = ActionInputs(
        git_username='wemogy IT',
        git_email='it@wemogy.com',
        prefix='app-v',
        create_tag=True
    )

    # Act
    first_commit = repo.commit(CommitMessages.FIX)
    first_output = run_action(inputs)

    repo.commit(CommitMessages.FIX)
    second_output = run_action(inputs)

    # Assert
    assert_that(first_output).is_equal_to(_hotfix_output('0.0.1', prefix='app-v'))
    assert_that(second_output).is_equal_to(_hotfix_output('0.0.1', prefix='app-v'))

    assert_that([tag.name for tag in repo.repo.tags]).is_equal_to(['app-v0.0.1'])
    assert_that(repo.repo.tags['app-v0.0.1'].commit.hexsha).is_equal_to(first_commit.hexsha)


def test_version_taken_over_into_a_channel_that_is_ahead(repo: TestRepo) -> None:
    """
    Test Case: The beta channel takes over a version of pre that it already has, while its newest tag is higher.

    Scenario (default prefix and bumping suffix, the tags are created by hand):

    1. ``v0.0.1-pre`` and ``v0.0.1-beta`` exist: the version went from pre to beta.
    2. ``v0.0.2-beta`` exists without a ``v0.0.2-pre``, so the current version of beta is ``v0.0.2-beta``, but
       the version to take over is still ``v0.0.1`` from pre.
    3. The beta channel runs without new commits. It computes ``v0.0.1-beta``, which differs from its current
       version, so it wants a tag. That tag exists, so the loop counts on to ``v0.0.1-beta-hotfix.1``.
    """
    # Arrange (lightweight tags: no git identity is configured before the first run of the action)
    commit = repo.commit(CommitMessages.FIX)
    repo.merge('main', 'release-beta')

    for tag in ('v0.0.1-pre', 'v0.0.1-beta', 'v0.0.2-beta'):
        repo.repo.create_tag(tag, ref=commit.hexsha)

    # Act
    actual_output = run_action(ActionInputs(
        git_username='wemogy IT',
        git_email='it@wemogy.com',
        suffix='beta',
        reference_version_suffix='pre',
        only_bump_suffix=True,
        create_tag=True
    ))

    # Assert
    assert_that(actual_output).is_equal_to(ActionOutputs(
        version='0.0.1-beta-hotfix.1',
        version_name='v0.0.1-beta-hotfix.1',
        previous_version='0.0.2-beta',
        previous_version_name='v0.0.2-beta',
        tag_created=True
    ))
    assert_that(repo.get_latest_tag_name()).is_equal_to('v0.0.1-beta-hotfix.1')
