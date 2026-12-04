"""
Test a bumping suffix without a number (``v1.2.2-hotfix``) on a channel that only bumps the suffix.

This is the one case in which the implementations of the action differ on purpose. The computed tag is the
existing one, and the suffix has no number to count on from. The Python implementation (with the ``semver``
package of the lock file, 3.0.2) never leaves its collision loop. The TypeScript implementation exits with an
error instead.
"""
# pylint: disable=duplicate-code,unused-import,redefined-outer-name
import os

import pytest
from assertpy import assert_that

from test_utils import ActionInputs, CommitMessages, logging, TestRepo, repo, run_action_cli
from test_utils.action import ACTION_COMMAND_ENV

pytestmark = pytest.mark.skipif(
    not os.environ.get(ACTION_COMMAND_ENV, '').strip(),
    reason='The Python implementation never exits in this case (endless collision loop with semver 3.0.2). '
           f'Only the TypeScript implementation is tested, set {ACTION_COMMAND_ENV} to run it.'
)


@pytest.mark.parametrize('create_tag', [False, True])
def test_bumping_suffix_without_number(repo: TestRepo, create_tag: bool) -> None:
    """Test Case: The current version is ``v1.2.2-hotfix`` and a commit asks for the next hotfix."""
    # Arrange
    tagged_commit = repo.commit(CommitMessages.CHORE)
    repo.repo.create_tag('v1.2.2-hotfix', ref=tagged_commit.hexsha)
    repo.commit(CommitMessages.FIX)

    # Act
    result = run_action_cli(*ActionInputs(
        git_username='wemogy IT',
        git_email='it@wemogy.com',
        only_bump_suffix=True,
        create_tag=create_tag
    ).to_cli_arguments())

    # Assert
    assert_that(result.exit_code).is_equal_to(1)
    assert_that(result.log).contains('v1.2.2-hotfix already exists').contains('no number to increment')
    assert_that(result.github_output).is_equal_to('')
    assert_that(result.created_tag_names).is_empty()
    assert_that([tag.name for tag in repo.repo.tags]).is_equal_to(['v1.2.2-hotfix'])
