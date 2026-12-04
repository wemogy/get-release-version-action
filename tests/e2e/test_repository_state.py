"""
Test the action in directories and repositories that are not the usual checkout of a branch.

The expectations are what the action does today. The cases that look odd are marked with ``ODD``.
"""
# pylint: disable=duplicate-code,unused-import,redefined-outer-name
import pytest
from assertpy import assert_that
from git import Repo
from pytest import TempPathFactory

from test_utils import ActionInputs, ActionOutputs, CommitMessages, logging, TestRepo, repo, run_action, run_action_cli

MODES = ['semantic', 'hash-based']


@pytest.mark.parametrize('mode', MODES)
def test_directory_is_no_repository(tmp_path_factory: TempPathFactory, mode: str) -> None:
    """Test Case: The action runs in a directory that is no git repository."""
    # Arrange
    directory = tmp_path_factory.mktemp('no-repository')

    # Act
    result = run_action_cli('--create-tag', 'false', '--mode', mode, cwd=directory)

    # Assert
    assert_that(result.exit_code).is_equal_to(1)
    assert_that(result.github_output).is_equal_to('')


@pytest.mark.parametrize('mode', MODES)
def test_subdirectory_of_a_repository(repo: TestRepo, mode: str) -> None:
    """
    Test Case: The action runs in a subdirectory of a git repository.

    ODD: the repository is only looked for in the current directory, not in its parents like git does.
    """
    # Arrange
    repo.commit(CommitMessages.FIX)
    directory = repo.path / 'subdirectory'
    directory.mkdir()

    # Act
    result = run_action_cli('--create-tag', 'false', '--mode', mode, cwd=directory)

    # Assert
    assert_that(result.exit_code).is_equal_to(1)
    assert_that(result.github_output).is_equal_to('')


def test_repository_without_commits(tmp_path_factory: TempPathFactory) -> None:
    """Test Case: The repository has no commit yet. Semantic mode reports ``0.0.0``, hash-based mode fails."""
    # Arrange
    directory = tmp_path_factory.mktemp('empty-repository')
    Repo.init(directory, initial_branch='main').close()

    # Act
    semantic_output = run_action(ActionInputs(create_tag=False), cwd=directory)
    hash_based_result = run_action_cli('--create-tag', 'false', '--mode', 'hash-based', cwd=directory)

    # Assert
    assert_that(semantic_output).is_equal_to(ActionOutputs(
        version='0.0.0',
        version_name='v0.0.0',
        previous_version='',
        previous_version_name='',
        tag_created=False
    ))

    # ODD: there is no commit to take the hash from, which is not handled.
    assert_that(hash_based_result.exit_code).is_equal_to(1)
    assert_that(hash_based_result.github_output).is_equal_to('')


def test_detached_head(repo: TestRepo) -> None:
    """Test Case: ``HEAD`` is a commit, not a branch. Only the commits reachable from it are counted."""
    # Arrange
    fix_commit = repo.commit(CommitMessages.FIX)
    repo.commit(CommitMessages.FEATURE)
    repo.repo.git.checkout(fix_commit.hexsha)

    # Act
    actual_output = run_action(ActionInputs(
        git_username='wemogy IT',
        git_email='it@wemogy.com',
        create_tag=True
    ))

    # Assert
    assert_that(actual_output.version_name).is_equal_to('v0.0.1')
    assert_that(repo.repo.tags['v0.0.1'].commit.hexsha).is_equal_to(fix_commit.hexsha)


def test_commits_of_other_branches_are_not_counted(repo: TestRepo) -> None:
    """Test Case: A ``feat:`` commit on another branch does not bump the version of the current branch."""
    # Arrange
    repo.commit(CommitMessages.FIX)
    repo.checkout('release')
    repo.commit(CommitMessages.FEATURE)
    repo.checkout('main')

    # Act
    actual_output = run_action(ActionInputs(create_tag=False))

    # Assert
    assert_that(actual_output.version_name).is_equal_to('v0.0.1')
