"""
Test how the action handles its inputs: defaults, ``NONE`` values, booleans, validation and exit codes.

The inputs are passed as raw command line arguments, like the container of the action receives them from
``action.yaml``. The expectations are what the action does today. The cases that look odd are marked with ``ODD``.
"""
# pylint: disable=duplicate-code,unused-import,redefined-outer-name
import pytest
from assertpy import assert_that

from test_utils import (
    ActionError, ActionInputs, ActionOutputs, ActionResult, CommitMessages, logging, TestRepo, repo, run_action,
    run_action_cli
)

IDENTITY = ('--git-username', 'wemogy IT', '--git-email', 'it@wemogy.com')
NO_TAG = ('--create-tag', 'false')

FIRST_PATCH = ActionOutputs(
    version='0.0.1',
    version_name='v0.0.1',
    previous_version='',
    previous_version_name='',
    tag_created=True
)
"""The outputs for a repository without tags and with one ``fix:`` commit, with the default inputs."""


def _assert_failed(result: ActionResult, exit_code: int, repo: TestRepo) -> None:
    """Assert that the action exited with ``exit_code``, wrote no outputs and created no tag."""
    assert_that(result.exit_code).is_equal_to(exit_code)
    assert_that(result.github_output).is_equal_to('')
    assert_that(result.created_tag_names).is_empty()
    assert_that(repo.repo.tags).is_empty()


def test_defaults(repo: TestRepo) -> None:
    """Test Case: Without arguments, only ``create-tag`` (default ``true``) needs more: the git identity."""
    # Arrange
    repo.commit(CommitMessages.FIX)

    # Act
    result_without_identity = run_action_cli()
    result_with_identity = run_action_cli(*IDENTITY)

    # Assert
    assert_that(result_without_identity.exit_code).is_equal_to(1)
    assert_that(result_without_identity.github_output).is_equal_to('')

    assert_that(result_with_identity.exit_code).is_equal_to(0)
    assert_that(result_with_identity.outputs).is_equal_to(FIRST_PATCH)
    assert_that(result_with_identity.created_tag_names).is_equal_to(['v0.0.1'])


def test_output_file_format(repo: TestRepo) -> None:
    """Test Case: The outputs are written as ``name=value`` lines, in a fixed order, booleans in lower case."""
    # Arrange
    repo.commit(CommitMessages.FIX)

    # Act
    result = run_action_cli(*NO_TAG)

    # Assert
    assert_that(result.exit_code).is_equal_to(0)
    assert_that(result.github_output).is_equal_to(
        'version=0.0.1\n'
        'version-name=v0.0.1\n'
        'previous-version=\n'
        'previous-version-name=\n'
        'tag-created=true\n'
    )


def test_output_file_is_overwritten(repo: TestRepo) -> None:
    """
    Test Case: The ``GITHUB_OUTPUT`` file already has content.

    ODD: the action replaces the content of the file instead of appending to it. GitHub gives every step its
    own file, so this goes unnoticed there.
    """
    # Arrange
    repo.commit(CommitMessages.FIX)

    # Act
    result = run_action_cli(*NO_TAG, github_output='other=value\n')

    # Assert
    assert_that(result.exit_code).is_equal_to(0)
    assert_that(result.raw_outputs).does_not_contain_key('other')
    assert_that(result.outputs).is_equal_to(FIRST_PATCH)


def test_without_output_file(repo: TestRepo) -> None:
    """Test Case: Without ``GITHUB_OUTPUT`` in the environment the action still succeeds and creates the tag."""
    # Arrange
    repo.commit(CommitMessages.FIX)

    # Act
    result = run_action_cli(*IDENTITY, github_output=None)

    # Assert
    assert_that(result.exit_code).is_equal_to(0)
    assert_that(result.created_tag_names).is_equal_to(['v0.0.1'])


@pytest.mark.parametrize('arguments', [
    pytest.param(('-v',), id='-v'),
    pytest.param(('--verbose',), id='--verbose'),
    pytest.param(('--suffix', 'NONE'), id='suffix NONE'),
    pytest.param(('--suffix', ''), id='suffix empty'),
    pytest.param(('--suffix', ' NONE '), id='suffix NONE with spaces'),
    pytest.param(('--suffix', '  '), id='suffix blank'),
    pytest.param(('--reference-version-suffix', 'NONE'), id='reference-version-suffix NONE'),
    pytest.param(('--reference-version-suffix', ''), id='reference-version-suffix empty'),
    pytest.param(('--git-username', 'NONE', '--git-email', 'NONE'), id='git identity NONE'),
    pytest.param(('--git-username', '', '--git-email', ''), id='git identity empty'),
    pytest.param(('--only-bump-suffix', 'false'), id='only-bump-suffix false'),
    pytest.param(('--only-bump-suffix', 'FALSE'), id='only-bump-suffix FALSE'),
    pytest.param(('--mode', 'semantic'), id='mode semantic'),
    pytest.param(('--prefix', 'v', '--bumping-suffix', 'hotfix'), id='prefix and bumping-suffix defaults'),
    pytest.param(('--create-tag', 'true', '--create-tag', 'false'), id='argument twice, the last one wins')
])
def test_arguments_that_equal_the_defaults(repo: TestRepo, arguments: tuple[str, ...]) -> None:
    """Test Case: Arguments that mean the same as the default values (apart from ``create-tag``)."""
    # Arrange
    repo.commit(CommitMessages.FIX)

    # Act
    result = run_action_cli(*arguments, *NO_TAG)

    # Assert
    assert_that(result.exit_code).is_equal_to(0)
    assert_that(result.outputs).is_equal_to(FIRST_PATCH)
    assert_that(repo.repo.tags).is_empty()


@pytest.mark.parametrize(('arguments', 'expected_version_name'), [
    pytest.param(('--suffix', 'pre'), 'v0.0.1-pre', id='suffix'),
    pytest.param(('--suffix=pre',), 'v0.0.1-pre', id='--name=value'),
    # ODD: only the upper case NONE means "no value"
    pytest.param(('--suffix', 'none'), 'v0.0.1-none', id='suffix none in lower case'),
    pytest.param(('--prefix', ''), '0.0.1', id='prefix empty'),
    pytest.param(('--prefix', 'release/'), 'release/0.0.1', id='prefix with slash'),
    # ODD: NONE is only "no value" for the suffixes and the git identity, for the others it is a text
    pytest.param(('--prefix', 'NONE'), 'NONE0.0.1', id='prefix NONE'),
    pytest.param(('--only-bump-suffix', 'true'), 'v0.0.0-hotfix.1', id='only-bump-suffix true'),
    pytest.param(('--only-bump-suffix', 'True'), 'v0.0.0-hotfix.1', id='only-bump-suffix True'),
    pytest.param(('--only-bump-suffix', 'TRUE'), 'v0.0.0-hotfix.1', id='only-bump-suffix TRUE'),
    pytest.param(('--only-bump-suffix', 'true', '--bumping-suffix', 'fix'), 'v0.0.0-fix.1', id='bumping-suffix'),
    pytest.param(
        ('--only-bump-suffix', 'true', '--bumping-suffix', 'NONE'), 'v0.0.0-NONE.1', id='bumping-suffix NONE'
    ),
    # ODD: an empty bumping suffix is accepted and gives a version with a bare number as prerelease
    pytest.param(('--only-bump-suffix', 'true', '--bumping-suffix', ''), 'v0.0.0-1', id='bumping-suffix empty'),
    pytest.param(
        ('--only-bump-suffix', 'true', '--suffix', 'beta'), 'v0.0.0-beta-hotfix.1', id='suffix before bumping-suffix'
    )
])
def test_arguments_that_change_the_version_name(
        repo: TestRepo,
        arguments: tuple[str, ...],
        expected_version_name: str
) -> None:
    """Test Case: Arguments that change the name of the first version (one ``fix:`` commit, no tags)."""
    # Arrange
    repo.commit(CommitMessages.FIX)

    # Act
    result = run_action_cli(*arguments, *NO_TAG)

    # Assert
    assert_that(result.exit_code).is_equal_to(0)
    assert_that(result.outputs.version_name).is_equal_to(expected_version_name)
    assert_that(result.outputs.tag_created).is_true()


@pytest.mark.parametrize(('arguments', 'expected_exit_code'), [
    # Rejected by the argument parser: exit code 2
    pytest.param(('--mode', 'unknown', *NO_TAG), 2, id='unknown mode'),
    pytest.param(('--mode', 'Semantic', *NO_TAG), 2, id='mode in another case'),
    pytest.param(('--mode', 'NONE', *NO_TAG), 2, id='mode NONE'),
    pytest.param(('--mode', '', *NO_TAG), 2, id='mode empty'),
    pytest.param(('--unknown', 'value', *NO_TAG), 2, id='unknown argument'),
    pytest.param(('--pre', 'x', *NO_TAG), 2, id='abbreviated argument'),
    pytest.param(('value', *NO_TAG), 2, id='positional argument'),
    pytest.param(('--create-tag',), 2, id='argument without value'),

    # Rejected by the action: exit code 1
    pytest.param(('--create-tag', 'yes'), 1, id='create-tag is no boolean'),
    pytest.param(('--create-tag', ''), 1, id='create-tag empty'),
    pytest.param(('--create-tag', 'NONE'), 1, id='create-tag NONE'),
    pytest.param(('--only-bump-suffix', '1', *NO_TAG), 1, id='only-bump-suffix is no boolean'),
    pytest.param(('--only-bump-suffix', ' true', *NO_TAG), 1, id='only-bump-suffix with a space'),
    pytest.param(('--create-tag', 'true'), 1, id='create-tag without git identity'),
    pytest.param(('--create-tag', 'true', '--git-username', 'wemogy IT'), 1, id='create-tag without git email'),
    pytest.param(('--create-tag', 'true', '--git-email', 'it@wemogy.com'), 1, id='create-tag without git username'),
    pytest.param(
        ('--create-tag', 'true', '--git-username', 'NONE', '--git-email', 'it@wemogy.com'), 1,
        id='create-tag with git username NONE'
    ),
    pytest.param(
        ('--create-tag', 'true', '--git-username', 'wemogy IT', '--git-email', ''), 1,
        id='create-tag with git email empty'
    )
])
def test_rejected_arguments(repo: TestRepo, arguments: tuple[str, ...], expected_exit_code: int) -> None:
    """Test Case: Arguments that make the action fail before it writes outputs or creates a tag."""
    # Arrange
    repo.commit(CommitMessages.FIX)

    # Act
    result = run_action_cli(*arguments)

    # Assert
    _assert_failed(result, expected_exit_code, repo)


def test_help(repo: TestRepo) -> None:
    """Test Case: ``--help`` exits successfully without running the action."""
    # Arrange
    repo.commit(CommitMessages.FIX)

    # Act
    result = run_action_cli('--help')

    # Assert
    _assert_failed(result, 0, repo)


def test_git_identity_is_required_even_if_no_tag_is_needed(repo: TestRepo) -> None:
    """
    Test Case: ``create-tag`` is ``true``, the git identity is missing and no commit bumps the version.

    The identity is checked before the commits are analysed, so the action fails although it would not
    create a tag.
    """
    # Arrange
    repo.commit(CommitMessages.CHORE)

    # Act
    result = run_action_cli('--create-tag', 'true')

    # Assert
    _assert_failed(result, 1, repo)


def test_run_action_raises_on_failure(repo: TestRepo) -> None:
    """Test Case: ``run_action`` reports a failed run as an exception that carries the result."""
    # Arrange
    repo.commit(CommitMessages.FIX)

    # Act / Assert
    with pytest.raises(ActionError) as error:
        run_action(ActionInputs(create_tag=True, git_username=None, git_email=None))

    assert_that(error.value.result.exit_code).is_equal_to(1)
    assert_that(error.value.result.github_output).is_equal_to('')
