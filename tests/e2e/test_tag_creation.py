"""
Test what the action leaves behind in the repository: the tag, the git identity and the pushed tag.

The expectations are what the action does today. The cases that look odd are marked with ``ODD``.
"""
# pylint: disable=duplicate-code,unused-import,redefined-outer-name
from pathlib import Path

from assertpy import assert_that
from git import Repo
from pytest import TempPathFactory

from test_utils import ActionInputs, ActionOutputs, CommitMessages, logging, TestRepo, repo, run_action, run_action_cli


def _inputs(create_tag: bool = True) -> ActionInputs:
    """Inputs of a plain release pipeline: no suffixes and semantic bumps."""
    return ActionInputs(
        git_username='wemogy IT',
        git_email='it@wemogy.com',
        create_tag=create_tag
    )


def _get_local_git_config(repo: TestRepo) -> list[str]:
    """Get the names of the settings in the config file of the repository."""
    return [line.split('=', 1)[0] for line in repo.repo.git.config('--local', '--list').splitlines()]


def _create_remote(repo: TestRepo, name: str, path: Path) -> Repo:
    """Create an empty bare repository in ``path`` and add it as a remote of ``repo``."""
    remote_repo = Repo.init(path, bare=True)
    repo.repo.create_remote(name, str(path))
    return remote_repo


def test_first_release(repo: TestRepo) -> None:
    """Test Case: The first release in a repository without tags, counted from ``0.0.0``."""
    # Arrange
    commit = repo.commit(CommitMessages.FIX)

    # Act
    actual_output = run_action(_inputs())

    # Assert
    assert_that(actual_output).is_equal_to(ActionOutputs(
        version='0.0.1',
        version_name='v0.0.1',
        previous_version='',
        previous_version_name='',
        tag_created=True
    ))
    assert_that(repo.get_latest_tag_name()).is_equal_to('v0.0.1')
    assert_that([tag.name for tag in repo.repo.tags]).is_equal_to(['v0.0.1'])
    assert_that(repo.repo.tags['v0.0.1'].commit.hexsha).is_equal_to(commit.hexsha)


def test_tag_is_annotated_with_the_git_identity(repo: TestRepo) -> None:
    """Test Case: The tag is an annotated tag by the given user, who is also written to the git config."""
    # Arrange
    repo.commit(CommitMessages.FIX)
    assert_that(_get_local_git_config(repo)).does_not_contain('user.name', 'user.email')

    # Act
    run_action(_inputs())

    # Assert
    tag_object = repo.repo.tags['v0.0.1'].tag
    assert tag_object is not None, 'v0.0.1 is a lightweight tag'

    assert_that(tag_object.message).is_equal_to('Release v0.0.1')
    assert_that(tag_object.tagger.name).is_equal_to('wemogy IT')
    assert_that(tag_object.tagger.email).is_equal_to('it@wemogy.com')

    # The identity stays in the config of the repository (not in the global one).
    assert_that(repo.repo.git.config('--local', 'user.name')).is_equal_to('wemogy IT')
    assert_that(repo.repo.git.config('--local', 'user.email')).is_equal_to('it@wemogy.com')


def test_create_tag_disabled(repo: TestRepo) -> None:
    """Test Case: Without ``create-tag`` the outputs are the same, but the repository is left untouched."""
    # Arrange
    repo.commit(CommitMessages.FIX)

    expected_output = ActionOutputs(
        version='0.0.1',
        version_name='v0.0.1',
        previous_version='',
        previous_version_name='',
        # ODD: ``tag-created`` says that a new version is needed, not that the tag was created.
        tag_created=True
    )

    # Act
    first_output = run_action(_inputs(create_tag=False))
    second_output = run_action(ActionInputs(create_tag=False))

    # Assert
    assert_that(first_output).is_equal_to(expected_output)
    assert_that(second_output).is_equal_to(expected_output)

    assert_that(repo.get_latest_tag_name()).is_none()
    assert_that(repo.repo.tags).is_empty()
    assert_that(_get_local_git_config(repo)).does_not_contain('user.name', 'user.email')


def test_only_chore_commits_without_tags(repo: TestRepo) -> None:
    """Test Case: No commit bumps the version and there is no tag: ``0.0.0`` and no tag."""
    # Arrange
    repo.commit(CommitMessages.CHORE)
    repo.commit('docs: test')
    repo.commit('no conventional commit')

    # Act
    actual_output = run_action(_inputs())

    # Assert
    assert_that(actual_output).is_equal_to(ActionOutputs(
        version='0.0.0',
        version_name='v0.0.0',
        previous_version='',
        previous_version_name='',
        tag_created=False
    ))
    assert_that(repo.repo.tags).is_empty()

    # The git identity is only written when a tag is created.
    assert_that(_get_local_git_config(repo)).does_not_contain('user.name', 'user.email')


def test_only_chore_commits_after_a_version(repo: TestRepo) -> None:
    """Test Case: No commit since the last version bumps: the version stays and no tag is created."""
    # Arrange
    repo.commit(CommitMessages.FEATURE)
    run_action(_inputs())

    expected_output = ActionOutputs(
        version='0.1.0',
        version_name='v0.1.0',
        previous_version='0.1.0',
        previous_version_name='v0.1.0',
        tag_created=False
    )

    # Act
    output_without_commits = run_action(_inputs())

    repo.commit(CommitMessages.CHORE)
    repo.commit('refactor: test')
    output_with_chore_commits = run_action(_inputs())

    # Assert
    assert_that(output_without_commits).is_equal_to(expected_output)
    assert_that(output_with_chore_commits).is_equal_to(expected_output)
    assert_that([tag.name for tag in repo.repo.tags]).is_equal_to(['v0.1.0'])


def test_tag_is_pushed_to_origin(repo: TestRepo, tmp_path_factory: TempPathFactory) -> None:
    """Test Case: The repository has a remote called ``origin``: the new tag is pushed to it."""
    # Arrange
    repo.commit(CommitMessages.FIX)

    with _create_remote(repo, 'origin', tmp_path_factory.mktemp('remote')) as remote_repo:
        # Act
        actual_output = run_action(_inputs())

        # Assert
        assert_that(actual_output.version_name).is_equal_to('v0.0.1')
        assert_that([tag.name for tag in remote_repo.tags]).is_equal_to(['v0.0.1'])


def test_nothing_is_pushed_without_create_tag(repo: TestRepo, tmp_path_factory: TempPathFactory) -> None:
    """Test Case: The repository has a remote, but ``create-tag`` is ``false``: nothing is pushed."""
    # Arrange
    repo.commit(CommitMessages.FIX)

    with _create_remote(repo, 'origin', tmp_path_factory.mktemp('remote')) as remote_repo:
        # Act
        actual_output = run_action(_inputs(create_tag=False))

        # Assert
        assert_that(actual_output.version_name).is_equal_to('v0.0.1')
        assert_that(remote_repo.tags).is_empty()


def test_remote_with_another_name(repo: TestRepo, tmp_path_factory: TempPathFactory) -> None:
    """
    Test Case: The only remote of the repository is not called ``origin``.

    ODD (suspected bug): the action pushes to ``origin`` whenever the repository has any remote. Here the
    push fails: the action exits with an error and without outputs, but the tag stays in the local repository.
    """
    # Arrange
    repo.commit(CommitMessages.FIX)

    with _create_remote(repo, 'upstream', tmp_path_factory.mktemp('remote')) as remote_repo:
        # Act
        result = run_action_cli(*_inputs().to_cli_arguments())

        # Assert
        assert_that(result.exit_code).is_equal_to(1)
        assert_that(result.github_output).is_equal_to('')
        assert_that(result.created_tag_names).is_equal_to(['v0.0.1'])
        assert_that(remote_repo.tags).is_empty()
