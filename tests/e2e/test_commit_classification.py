"""
Pin how a single commit message is classified: no bump, patch, minor or major.

The messages are parsed by the Angular commit parser of python-semantic-release. The expectations are what the
action does today, including the cases that look odd (marked with ``ODD``), so that another parser can be
checked against them.
"""
# pylint: disable=duplicate-code,unused-import,redefined-outer-name
import pytest
from assertpy import assert_that

from test_utils import ActionInputs, ActionOutputs, logging, TestRepo, repo, run_action

NONE = '0.0.0'
PATCH = '0.0.1'
MINOR = '0.1.0'
MAJOR = '1.0.0'

CLASSIFICATION = [
    # The types that bump
    ('feat: add x', MINOR),
    ('fix: repair x', PATCH),
    ('perf: speed up x', PATCH),

    # The types that are known, but do not bump
    ('chore: x', NONE),
    ('docs: x', NONE),
    ('refactor: x', NONE),
    ('test: x', NONE),
    ('ci: x', NONE),
    ('build: x', NONE),
    ('style: x', NONE),

    # ODD: a revert bumps nothing, whatever it reverts
    ('revert: x', NONE),
    ('Revert "feat: x"', NONE),
    ('Revert "feat: x"\n\nThis reverts commit 1875d50.', NONE),

    # Unknown types
    ('wip: x', NONE),
    ('feature: x', NONE),
    ('bugfix: x', NONE),
    ('hotfix: x', NONE),
    ('release: x', NONE),
    ('deps: x', NONE),

    # ODD: types are case-sensitive
    ('Feat: x', NONE),
    ('FEAT: x', NONE),
    ('Fix: x', NONE),
    ('FIX: x', NONE),

    # Scopes
    ('feat(api): x', MINOR),
    ('fix(api): x', PATCH),
    ('chore(deps): x', NONE),
    ('feat(API): x', MINOR),
    ('feat(a b): x', MINOR),
    ('feat(a/b): x', MINOR),
    ('feat(a-b,c): x', MINOR),
    # ODD: an empty scope makes the message unparseable
    ('feat(): x', NONE),

    # Breaking changes by "!"
    ('feat!: x', MAJOR),
    ('fix!: x', MAJOR),
    ('feat(api)!: x', MAJOR),
    ('fix(api)!: x', MAJOR),
    # ODD: "!" makes every known type a major bump, also the ones that do not bump on their own
    ('chore!: x', MAJOR),
    ('docs!: x', MAJOR),
    ('chore(deps)!: x', MAJOR),
    # ... but not an unknown type, and not with "!" before the scope
    ('unknown!: x', NONE),
    ('feat!(api): x', NONE),

    # Breaking changes by footer
    ('feat: x\n\nBREAKING CHANGE: y', MAJOR),
    ('fix: x\n\nBREAKING CHANGE: y', MAJOR),
    ('fix: x\n\nBREAKING-CHANGE: y', MAJOR),
    ('fix: x\n\nsome body\n\nBREAKING CHANGE: y', MAJOR),
    ('fix: x\n\nBREAKING CHANGE:y', MAJOR),
    ('fix: x\n\nBREAKING CHANGE: ', MAJOR),
    # ODD: the footer also makes a type major that does not bump on its own
    ('chore: x\n\nBREAKING CHANGE: y', MAJOR),
    # ... but not a message that is no conventional commit
    ('not conventional\n\nBREAKING CHANGE: y', NONE),
    # ODD: the footer only counts at the start of a paragraph, written exactly like this
    ('fix: x\nBREAKING CHANGE: y', PATCH),
    ('fix: x\n\nbody mentions BREAKING CHANGE: inline', PATCH),
    ('fix: x\n\nBREAKING CHANGE y', PATCH),
    ('fix: x\n\nBREAKING CHANGES: y', PATCH),
    ('fix: x\n\nbreaking change: y', PATCH),
    # ODD: with Windows line endings the footer is not found
    ('fix: x\r\n\r\nBREAKING CHANGE: y', PATCH),

    # Multi-line bodies: only the subject line decides
    ('fix: x\n\nmore\nlines\n\nand more', PATCH),
    ('fix(scope): x\n\nCloses #1', PATCH),
    ('feat: x\n', MINOR),
    ('chore: x\n\nfeat: y', NONE),

    # ODD: squash commits, the conventional lines in the body are ignored
    ('chore: squash (#1)\n\n* feat: a\n* fix: b', NONE),
    ('chore: squash (#1)\n\nfeat: a\n\nfix!: b', NONE),
    ('fix: squash (#1)\n\n* feat: a\n* feat!: b', PATCH),
    ('Add feature (#1)\n\n* feat: a\n* fix: b', NONE),

    # Merge commits
    ('Merge pull request #1 from wemogy/feat/x', NONE),
    ("Merge branch 'main' into release", NONE),
    # ODD: also when the body of the merge commit is the conventional title of the pull request
    ('Merge pull request #1 from wemogy/feat/x\n\nfeat: x', NONE),

    # Subjects around the conventional form
    ('feat: x (#12)', MINOR),
    ('feat: add `fix: y` support', MINOR),
    ('feat: x ', MINOR),
    ('feat:  x', MINOR),
    ('fix:\tx', PATCH),
    ('fix: ünïcödé ✓', PATCH),
    ('fixup! fix: x', NONE),
    ('squash! feat: x', NONE),
    ('Fix bug', NONE),
    # ODD: no space after the colon, or a space before it, makes the message unparseable
    ('feat:x', NONE),
    ('feat : x', NONE),
    ('feat (api): x', NONE),
    ('feat(api) : x', NONE),

    # ODD: leading whitespace makes the message unparseable
    (' feat: x', NONE),
    ('\tfix: x', NONE),
    ('\nfeat: x', NONE),

    # Empty-ish messages
    ('', NONE),
    (' ', NONE),
    ('\n', NONE),
    ('feat:', NONE),
    ('feat: ', NONE),
    ('feat', NONE),
    (':', NONE)
]


@pytest.mark.parametrize(('message', 'expected_version'), CLASSIFICATION, ids=[repr(c[0]) for c in CLASSIFICATION])
def test_classification(repo: TestRepo, message: str, expected_version: str) -> None:
    """
    Test Case: Run the action after one commit with ``message`` in a repository without tags.

    The commit is written with the exact message (``git commit`` would strip leading and trailing whitespace).
    The only other commit is the initial one, which is no conventional commit.
    """
    # Arrange
    repo.commit(message)

    # Act
    actual_output = run_action(ActionInputs(create_tag=False))

    # Assert
    assert_that(actual_output).is_equal_to(ActionOutputs(
        version=expected_version,
        version_name=f'v{expected_version}',
        previous_version='',
        previous_version_name='',
        tag_created=expected_version != NONE
    ))


def test_highest_bump_of_all_commits_wins(repo: TestRepo) -> None:
    """Test Case: Several commits since the last version are released as one bump, the highest of them."""
    # Arrange
    repo.commit('fix: a')
    repo.commit('feat: b')
    repo.commit('chore: c')
    repo.commit('fix: d')

    # Act
    actual_output = run_action(ActionInputs(create_tag=False))

    # Assert
    assert_that(actual_output.version_name).is_equal_to('v0.1.0')
