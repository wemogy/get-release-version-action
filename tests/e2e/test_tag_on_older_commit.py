"""Test that the current version is the highest version, not the tag on the newest commit."""
# pylint: disable=too-many-locals,too-many-statements,duplicate-code,unused-import,redefined-outer-name
from assertpy import assert_that

from test_utils import ActionInputs, ActionOutputs, CommitMessages, logging, TestRepo, repo, run_action


def _prod_inputs() -> ActionInputs:
    """Inputs of a plain release pipeline: no suffixes, semantic bumps and tag creation enabled."""
    return ActionInputs(
        git_username='wemogy IT',
        git_email='it@wemogy.com',
        prefix='v',
        suffix=None,
        reference_version_suffix=None,
        create_tag=True
    )


def test_higher_version_on_older_commit_is_the_current_version(repo: TestRepo) -> None:
    """
    Regression: a higher version whose tag points at an older commit must stay the current version.

    Scenario (a release that was cut by hand, where the tag was created by the GitHub release on the head of
    the default branch instead of on the released commit):

    1. ``v4.4.0`` is released. Its tag points at the newest commit.
    2. ``v5.0.0`` is tagged by hand on an older commit.
    3. A ``feat:`` commit is released. Counted from the tag on the newest commit this would be ``v4.5.0``,
       a version below one that already exists. It must be ``v5.1.0``.
    """
    # Arrange (lightweight tags: no git identity is configured before the first run of the action)
    older_commit = repo.commit(CommitMessages.FIX)
    newer_commit = repo.commit(CommitMessages.CHORE)

    repo.repo.create_tag('v4.4.0', ref=newer_commit.hexsha)
    repo.repo.create_tag('v5.0.0', ref=older_commit.hexsha)

    # Act
    repo.commit(CommitMessages.FEATURE)
    repo.merge('main', 'release-prod')
    actual_output = run_action(_prod_inputs())

    # Assert
    assert_that(actual_output).is_equal_to(ActionOutputs(
        version='5.1.0',
        version_name='v5.1.0',
        previous_version='5.0.0',
        previous_version_name='v5.0.0',
        tag_created=True
    ))
    assert_that(repo.get_latest_tag_name()).is_equal_to('v5.1.0')


def test_hotfix_of_the_highest_version_is_newer_than_that_version(repo: TestRepo) -> None:
    """A hotfix tag counts as newer than the version it fixes, whatever the commit dates say."""
    # Arrange
    older_commit = repo.commit(CommitMessages.FIX)
    newer_commit = repo.commit(CommitMessages.CHORE)

    repo.repo.create_tag('v1.0.0', ref=newer_commit.hexsha)
    repo.repo.create_tag('v1.0.0-hotfix.1', ref=older_commit.hexsha)

    inputs = ActionInputs(
        git_username='wemogy IT',
        git_email='it@wemogy.com',
        prefix='v',
        suffix=None,
        reference_version_suffix=None,
        only_bump_suffix=True,
        create_tag=True
    )

    # Act
    repo.commit(CommitMessages.FIX)
    repo.merge('main', 'release-prod')
    actual_output = run_action(inputs)

    # Assert
    assert_that(actual_output.version_name).is_equal_to('v1.0.0-hotfix.2')
    assert_that(actual_output.previous_version_name).is_equal_to('v1.0.0-hotfix.1')


def test_build_metadata_does_not_change_the_order(repo: TestRepo) -> None:
    """A tag with build metadata (``v5.0.0+build.1``) is ordered by its version like any other tag."""
    # Arrange
    older_commit = repo.commit(CommitMessages.FIX)
    newer_commit = repo.commit(CommitMessages.CHORE)

    repo.repo.create_tag('v4.4.0', ref=newer_commit.hexsha)
    repo.repo.create_tag('v5.0.0+build.1', ref=older_commit.hexsha)

    # Act
    repo.commit(CommitMessages.FEATURE)
    repo.merge('main', 'release-prod')
    actual_output = run_action(_prod_inputs())

    # Assert
    assert_that(actual_output.previous_version_name).is_equal_to('v5.0.0+build.1')
    assert_that(actual_output.version_name).is_equal_to('v5.1.0')
