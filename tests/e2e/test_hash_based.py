"""
Test the ``hash-based`` mode: the version is the abbreviated hash of the commit on ``HEAD``.

The expectations are what the action does today. The cases that look odd are marked with ``ODD``.
"""
# pylint: disable=duplicate-code,unused-import,redefined-outer-name
from assertpy import assert_that

from test_utils import ActionInputs, ActionOutputs, CommitMessages, logging, TestRepo, repo, run_action


def _inputs(
        prefix: str = 'v',
        suffix: str | None = None,
        reference_version_suffix: str | None = None,
        create_tag: bool = True
) -> ActionInputs:
    return ActionInputs(
        git_username='wemogy IT',
        git_email='it@wemogy.com',
        prefix=prefix,
        suffix=suffix,
        reference_version_suffix=reference_version_suffix,
        create_tag=create_tag,
        mode='hash-based'
    )


def test_first_run(repo: TestRepo) -> None:
    """Test Case: The first run tags ``HEAD`` with its hash. The commit messages play no role."""
    # Arrange
    commit = repo.commit(CommitMessages.CHORE)
    version = commit.hexsha[:7]

    # Act
    actual_output = run_action(_inputs())

    # Assert
    assert_that(actual_output).is_equal_to(ActionOutputs(
        version=version,
        version_name=f'v{version}',
        previous_version='',
        previous_version_name='',
        tag_created=True
    ))
    assert_that(repo.get_latest_tag_name()).is_equal_to(f'v{version}')
    assert_that(repo.repo.tags[f'v{version}'].commit.hexsha).is_equal_to(commit.hexsha)


def test_new_commit(repo: TestRepo) -> None:
    """Test Case: A new commit gets a new version, the previous version is the hash that was tagged before."""
    # Arrange
    first_commit = repo.commit(CommitMessages.FIX)
    first_version = first_commit.hexsha[:7]
    run_action(_inputs())

    second_commit = repo.commit('no conventional commit')
    second_version = second_commit.hexsha[:7]

    # Act
    actual_output = run_action(_inputs())

    # Assert
    assert_that(actual_output).is_equal_to(ActionOutputs(
        version=second_version,
        version_name=f'v{second_version}',
        previous_version=first_version,
        # ODD: unlike in semantic mode, the name of the previous version comes without the prefix.
        previous_version_name=first_version,
        tag_created=True
    ))
    assert_that(repo.get_latest_tag_name()).is_equal_to(f'v{second_version}')


def test_no_change(repo: TestRepo) -> None:
    """Test Case: A second run on the same commit creates no tag, but still reports one."""
    # Arrange
    commit = repo.commit(CommitMessages.FIX)
    version = commit.hexsha[:7]
    run_action(_inputs())

    # Act
    actual_output = run_action(_inputs())

    # Assert
    assert_that(actual_output).is_equal_to(ActionOutputs(
        version=version,
        version_name=f'v{version}',
        previous_version=version,
        previous_version_name=version,
        # ODD: nothing changed, but the name of the previous version (without the prefix) never equals the
        # name of the version (with the prefix), which the action takes for a change.
        tag_created=True
    ))
    assert_that([tag.name for tag in repo.repo.tags]).is_equal_to([f'v{version}'])


def test_no_change_without_prefix(repo: TestRepo) -> None:
    """Test Case: With an empty prefix, a second run on the same commit reports no change."""
    # Arrange
    commit = repo.commit(CommitMessages.FIX)
    version = commit.hexsha[:7]
    first_output = run_action(_inputs(prefix=''))

    # Act
    actual_output = run_action(_inputs(prefix=''))

    # Assert
    assert_that(first_output.tag_created).is_true()
    assert_that(actual_output).is_equal_to(ActionOutputs(
        version=version,
        version_name=version,
        previous_version=version,
        previous_version_name=version,
        tag_created=False
    ))
    assert_that([tag.name for tag in repo.repo.tags]).is_equal_to([version])


def test_create_tag_disabled(repo: TestRepo) -> None:
    """Test Case: Without ``create-tag`` the version is reported, but no tag is created."""
    # Arrange
    version = repo.commit(CommitMessages.FIX).hexsha[:7]

    # Act
    actual_output = run_action(ActionInputs(mode='hash-based', create_tag=False))

    # Assert
    assert_that(actual_output).is_equal_to(ActionOutputs(
        version=version,
        version_name=f'v{version}',
        previous_version='',
        previous_version_name='',
        tag_created=True
    ))
    assert_that(repo.repo.tags).is_empty()


def test_suffix(repo: TestRepo) -> None:
    """Test Case: The suffix is appended to the hash. The channel does not find its own tags again."""
    # Arrange
    version = repo.commit(CommitMessages.FIX).hexsha[:7]

    expected_output = ActionOutputs(
        version=f'{version}-beta',
        version_name=f'v{version}-beta',
        previous_version='',
        previous_version_name='',
        tag_created=True
    )

    # Act
    first_output = run_action(_inputs(suffix='beta'))
    second_output = run_action(_inputs(suffix='beta'))

    # Assert
    assert_that(first_output).is_equal_to(expected_output)

    # ODD: the previous version is looked up with the reference version suffix, not with the suffix. Without
    # a reference version suffix, the tag of the first run (v<hash>-beta) is not found as the previous version.
    assert_that(second_output).is_equal_to(expected_output)
    assert_that([tag.name for tag in repo.repo.tags]).is_equal_to([f'v{version}-beta'])


def test_reference_version_suffix(repo: TestRepo) -> None:
    """Test Case: The previous version is the newest tag with the reference version suffix."""
    # Arrange: the beta channel tags two commits
    first_version = repo.commit(CommitMessages.FIX).hexsha[:7]
    run_action(_inputs(suffix='beta'))

    second_version = repo.commit(CommitMessages.FIX).hexsha[:7]
    run_action(_inputs(suffix='beta'))

    third_version = repo.commit(CommitMessages.FIX).hexsha[:7]

    # Act: the prod channel (no suffix) refers to the beta channel
    actual_output = run_action(_inputs(reference_version_suffix='beta'))

    # Assert
    assert_that(actual_output).is_equal_to(ActionOutputs(
        version=third_version,
        version_name=f'v{third_version}',
        # The previous version is the hash of the reference version: no prefix and no suffix.
        previous_version=second_version,
        previous_version_name=second_version,
        tag_created=True
    ))
    assert_that(sorted(tag.name for tag in repo.repo.tags)).is_equal_to(sorted([
        f'v{first_version}-beta',
        f'v{second_version}-beta',
        f'v{third_version}'
    ]))


def test_previous_version_is_the_tag_on_the_newest_commit(repo: TestRepo) -> None:
    """Test Case: The previous version is the hash tag on the newest commit, also when ``HEAD`` is older."""
    # Arrange
    older_commit = repo.commit(CommitMessages.FIX)
    run_action(_inputs())

    newer_commit = repo.commit(CommitMessages.FIX)
    run_action(_inputs())

    # Act
    repo.repo.git.checkout(older_commit.hexsha)
    actual_output = run_action(_inputs())

    # Assert
    assert_that(actual_output).is_equal_to(ActionOutputs(
        version=older_commit.hexsha[:7],
        version_name=f'v{older_commit.hexsha[:7]}',
        previous_version=newer_commit.hexsha[:7],
        previous_version_name=newer_commit.hexsha[:7],
        tag_created=True
    ))
    assert_that(repo.repo.tags).is_length(2)


def test_tags_that_are_no_hash_are_ignored(repo: TestRepo) -> None:
    """Test Case: Semantic version tags and other tags are not the previous version."""
    # Arrange
    commit = repo.commit(CommitMessages.FIX)
    repo.repo.create_tag('v1.2.3', ref=commit.hexsha)
    repo.repo.create_tag('latest', ref=commit.hexsha)
    # The hash of another commit
    repo.repo.create_tag('v1875d50', ref=commit.hexsha)

    # Act
    actual_output = run_action(_inputs(create_tag=False))

    # Assert
    assert_that(actual_output.previous_version_name).is_equal_to('')
    assert_that(actual_output.version).is_equal_to(commit.hexsha[:7])


def test_only_bump_suffix_is_ignored(repo: TestRepo) -> None:
    """Test Case: ``only-bump-suffix`` and ``bumping-suffix`` play no role in hash-based mode."""
    # Arrange
    version = repo.commit(CommitMessages.FIX).hexsha[:7]
    run_action(_inputs())

    # Act
    actual_output = run_action(ActionInputs(
        mode='hash-based',
        only_bump_suffix=True,
        bumping_suffix='hotfix',
        create_tag=False
    ))

    # Assert
    assert_that(actual_output.version_name).is_equal_to(f'v{version}')
    assert_that(actual_output.previous_version_name).is_equal_to(version)


def test_prefix_is_removed_from_the_hash(repo: TestRepo) -> None:
    """
    Test Case: The prefix is the first character of the hash of the previous version.

    ODD (suspected bug): the previous version is a hash without the prefix, but the action removes the prefix
    from it anyway. A hash that starts with the prefix loses its first characters in ``previous-version``.
    """
    # Arrange
    first_version = repo.commit(CommitMessages.FIX).hexsha[:7]
    prefix = first_version[0]
    run_action(_inputs(prefix=prefix))

    second_version = repo.commit(CommitMessages.FIX).hexsha[:7]

    # Act
    actual_output = run_action(_inputs(prefix=prefix))

    # Assert
    assert_that(actual_output).is_equal_to(ActionOutputs(
        version=second_version,
        version_name=f'{prefix}{second_version}',
        previous_version=first_version.removeprefix(prefix),
        previous_version_name=first_version,
        tag_created=True
    ))
    assert_that(actual_output.previous_version).is_length(6)
