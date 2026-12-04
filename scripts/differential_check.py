#!/usr/bin/env python3
"""
Compare two implementations of the action on random repositories and inputs.

Every case builds a small git repository (random commit messages, a merge, tags of many shapes, sometimes a
remote), copies it once per implementation and runs both with the same arguments, twice in a row (the second run
sees the tag of the first one). After each run it compares the exit code, the content of the ``GITHUB_OUTPUT``
file, the tags (name, kind, commit, message, tagger), the remote tags and the local git config. Only the standard
library and the ``git`` command line are needed.

    python3 scripts/differential_check.py \\
        --reference "/path/to/venv/bin/python $PWD/get_release_version_action/app.py" \\
        --candidate "node $PWD/dist/index.js" --cases 600 --seed 1

The commands are run in the directories of the generated repositories: use absolute paths in them.

A reference run that does not exit in time while the candidate exits with ``SuffixBumpError`` is the one known
difference (a bumping suffix without a number, see the README) and is counted separately.
"""
from __future__ import annotations

import argparse
import os
import random
import shlex
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TIMEOUT_SECONDS = 20
GIT_ENV = {
    'GIT_AUTHOR_NAME': 'Test', 'GIT_AUTHOR_EMAIL': 'test@example.com',
    'GIT_COMMITTER_NAME': 'Test', 'GIT_COMMITTER_EMAIL': 'test@example.com'
}

MESSAGES: list[str | bytes] = [
    'feat: x', 'fix: x', 'perf: x', 'chore: x', 'docs: x', 'refactor: x', 'feat!: x', 'fix(api)!: x', 'chore!: x',
    'feat(api): x', 'feat(): x', 'Feat: x', 'revert: x', 'wip: x', 'no conventional commit', '', ' ', '\n',
    'fix: x\n\nBREAKING CHANGE: y', 'chore: x\n\nBREAKING-CHANGE: y', 'fix: x\nBREAKING CHANGE: y',
    'fix: x\r\n\r\nBREAKING CHANGE: y', 'fix: x\n\nbody\n\n  BREAKING CHANGE: y', 'fix: x\n\na\nBREAKING CHANGE: y',
    'chore: squash (#1)\n\n* feat: a\n* fix!: b', 'Merge pull request #1 from a/b\n\nfeat: x', ' feat: x',
    'feat:x', 'feat:\tx', 'feat: x', 'feat: x', 'feat:﻿x', 'fix: ü✓', 'feat: x\n',
    'fix: x\n\n\n\nBREAKING CHANGE: y', 'fix: x\n\n\nBREAKING CHANGE: y', 'test: x\n\n\x0bBREAKING CHANGE: y',
    'build: x\n\n\x85BREAKING CHANGE: y', 'ci: x\n\n\x1fBREAKING CHANGE: y', 'style: x\n\n﻿BREAKING CHANGE: y',
    # Not UTF-8
    b'feat: caf\xe9', b'fix: \xff\xfe x\n\nBREAKING CHANGE: \xc3', b'\xfffeat: x'
]
VERSIONS = ['0.0.0', '0.0.1', '0.1.0', '1.0.0', '1.2.3', '1.2.10', '1.10.0', '2.0.0', '10.0.0', '1.2', '1', '01.2.3']
JUNK_TAGS = ['latest', 'vnext', 'V1.2.3', '1.2.3', 'v1.2.3+build.5', 'v1.2.3+build-5', 'v1.2.3-rc.1', 'v1.2.3-x-y-z']
ARGUMENT_TOKENS = [
    '--prefix', '--suffix', '--reference-version-suffix', '--bumping-suffix', '--only-bump-suffix', '--create-tag',
    '--git-username', '--git-email', '--mode', '--suffix=pre', '--prefix=', '--mode=hash-based', '--verbose=1',
    '-v', '-vv', '-vh', '-vx', '-v=1', '-h', '--help', '--verbose', '--', '-', '', '-1', '-.5', '-x', '--pre',
    'value', 'true', 'false', 'True', 'NONE', 'semantic', 'hash-based', 'a b', '-a b', 'pre', 'hotfix', 'v'
]


def git(
        cwd: Path, *args: str, stdin: bytes | None = None, env: dict[str, str] | None = None, check: bool = True
) -> str:
    process = subprocess.run(
        ['git', *args], cwd=cwd, input=stdin, capture_output=True, check=False,
        env={**os.environ, **GIT_ENV, **(env or {})}
    )

    if check and process.returncode != 0:
        raise RuntimeError(f'git {args} failed: {process.stderr.decode()}')

    return process.stdout.decode('utf-8', 'replace').strip()


def build_case(rnd: random.Random, directory: Path) -> list[str]:
    """Build the repository of a case in ``directory / 'repo'`` and return the arguments of the action."""
    repo = directory / 'repo'
    repo.mkdir()
    git(repo, 'init', '--quiet', '--initial-branch', 'main')
    tree = git(repo, 'hash-object', '-t', 'tree', '-w', '--stdin', stdin=b'')

    prefix = rnd.choice(['v', 'v', 'v', '', 'app-v', 'release/'])
    suffix = rnd.choice([None, None, None, 'pre', 'beta', 'rc'])
    reference_suffix = rnd.choice([None, None, None, 'pre', 'beta', 'dev'])
    bumping_suffix = rnd.choice(['hotfix', 'hotfix', 'hotfix', 'hotfix', 'hf', 'hot-fix', ''])

    # Commits: a chain, sometimes with a side branch that is merged. Some commits share a date.
    clock = 1_700_000_000
    commits: list[str] = []

    def commit(message: str | bytes, parents: list[str]) -> str:
        nonlocal clock
        clock += rnd.choice([0, 1, 1, 1, 60])
        timezone = rnd.choice(['+0000', '+0200', '-0700'])
        date = {'GIT_AUTHOR_DATE': f'{clock} +0000', 'GIT_COMMITTER_DATE': f'{clock} {timezone}'}
        arguments = [argument for parent in parents for argument in ('-p', parent)]
        data = message if isinstance(message, bytes) else message.encode()
        sha = git(repo, 'commit-tree', tree, *arguments, stdin=data, env=date)
        commits.append(sha)
        return sha

    for count in range(rnd.randint(0, 6)):
        head = commit(rnd.choice(MESSAGES), commits[-1:])

        if count > 0 and rnd.random() < 0.2:
            side = commit(rnd.choice(MESSAGES), [commits[rnd.randrange(len(commits) - 1)]])
            commit(rnd.choice(MESSAGES), [head, side])

    if commits:
        git(repo, 'update-ref', 'refs/heads/main', commits[-1] if rnd.random() < 0.85 else rnd.choice(commits))

        if rnd.random() < 0.1:
            git(repo, 'checkout', '--quiet', '--detach', rnd.choice(commits))

    # Tags of the shapes the channels of the action create, and some that it does not.
    def tag_name(sha: str) -> str:
        kind = rnd.random()

        if kind < 0.12:
            return rnd.choice(JUNK_TAGS)
        if kind < 0.25:
            return prefix + sha[:7] + rnd.choice(['', '', f'-{suffix}', f'-{reference_suffix}'])

        number = rnd.choice(['1', '2', '3', '9', '10'])
        tail = rnd.choice([
            '', '', '', f'-{suffix}', f'-{reference_suffix}', f'-{bumping_suffix}.{number}',
            f'-{suffix}-{bumping_suffix}.{number}', f'-{reference_suffix}-{bumping_suffix}.{number}', '+build.5',
            f'-{bumping_suffix}' if rnd.random() < 0.15 else ''
        ])
        return rnd.choice([prefix, prefix, prefix, 'v', '']) + rnd.choice(VERSIONS) + tail.replace('-None', '')

    for _ in range(rnd.randint(0, 7) if commits else 0):
        sha = rnd.choice(commits)
        name = tag_name(sha)

        if rnd.random() < 0.3:
            date = {'GIT_COMMITTER_DATE': '1700000000 +0000'}
            git(repo, 'tag', '--annotate', '--message', 'x', name, sha, check=False, env=date)
        else:
            git(repo, 'tag', name, sha, check=False)

    if rnd.random() < 0.25:
        git(repo, 'pack-refs', '--all')

    if rnd.random() < 0.12:
        git(directory, 'init', '--quiet', '--bare', 'remote.git')
        git(repo, 'remote', 'add', rnd.choice(['origin', 'origin', 'upstream']), '../remote.git')

    if rnd.random() < 0.2:
        return [rnd.choice(ARGUMENT_TOKENS) for _ in range(rnd.randint(0, 6))]

    create_tag = rnd.random() < 0.5
    identity = create_tag and rnd.random() < 0.9

    return [
        '--prefix', prefix,
        '--suffix', suffix or rnd.choice(['NONE', '']),
        '--reference-version-suffix', reference_suffix or 'NONE',
        '--bumping-suffix', bumping_suffix,
        '--only-bump-suffix', rnd.choice(['true', 'false']),
        '--create-tag', 'true' if create_tag else 'false',
        '--git-username', 'wemogy IT' if identity else 'NONE',
        '--git-email', 'it@wemogy.com' if identity else 'NONE',
        '--mode', 'semantic' if rnd.random() < 0.8 else 'hash-based'
    ]


def run(command: list[str], directory: Path, arguments: list[str]) -> dict[str, str]:
    """Run an implementation in the repository of ``directory`` and return everything it left behind."""
    repo = directory / 'repo'
    output_file = directory / 'github_output'
    output_file.write_text('', encoding='utf-8')
    env = {**os.environ, 'GITHUB_OUTPUT': str(output_file), 'PYTHONPATH': str(ROOT)}

    try:
        process = subprocess.run(
            [*command, *arguments], cwd=repo, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, timeout=TIMEOUT_SECONDS, check=False
        )
        exit_code, log = str(process.returncode), process.stdout.decode('utf-8', 'replace')
    except subprocess.TimeoutExpired as error:
        exit_code, log = 'timeout', (error.stdout or b'').decode('utf-8', 'replace')

    commit = '%(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)'
    tag_format = f'%(refname) %(objecttype) {commit} %(taggername) %(taggeremail) %(contents)'
    remote = directory / 'remote.git'

    return {
        'exit code': exit_code,
        'outputs': output_file.read_text(encoding='utf-8'),
        'tags': git(repo, 'for-each-ref', f'--format={tag_format}', 'refs/tags'),
        'remote tags': (
            git(remote, 'for-each-ref', '--format=%(refname) %(objecttype)', 'refs/tags') if remote.exists() else ''
        ),
        'config': git(repo, 'config', '--local', '--list'),
        'log': log
    }


def check_case(seed: int, commands: tuple[list[str], list[str]], keep: Path | None) -> tuple[str, str, str]:
    """Run one case. Returns its result (``same``, ``known`` or ``different``), a description and what the
    reference implementation did (exit code and whether it reported or created a tag)."""
    rnd = random.Random(seed)

    with tempfile.TemporaryDirectory(prefix='differential-') as temporary:
        template = Path(temporary) / 'template'
        template.mkdir()
        arguments = build_case(rnd, template)
        results = []

        for index, command in enumerate(commands):
            directory = Path(temporary) / f'run-{index}'
            shutil.copytree(template, directory, symlinks=True)
            first_run = run(command, directory, arguments)
            second_run = run(command, directory, arguments)
            results.append({**first_run, **{f'{key} (second run)': value for key, value in second_run.items()}})

        reference, candidate = results
        differences = [key for key in reference if not key.startswith('log') and reference[key] != candidate[key]]
        description = f'seed {seed}: {shlex.join(arguments)}'
        outcome = f'exit {reference["exit code"]}'

        if 'tag-created=true' in reference['outputs']:
            outcome += ', new version'
        if 'wemogy IT' in reference['tags']:
            outcome += ', tag created'

        if not differences:
            return 'same', description, outcome

        reference_timed_out = reference['exit code'] == 'timeout'

        if reference_timed_out and candidate['exit code'] == '1' and 'SuffixBumpError' in candidate['log']:
            # The second run of the reference implementation times out again.
            return 'known', description, outcome

        if keep is not None:
            shutil.copytree(temporary, keep / f'seed-{seed}', symlinks=True)

        for key in differences:
            description += f'\n  {key}:\n    reference: {reference[key]!r}\n    candidate: {candidate[key]!r}'

        return 'different', description, outcome


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--reference', default=f'{sys.executable} {ROOT / "get_release_version_action" / "app.py"}')
    parser.add_argument('--candidate', default=f'node {ROOT / "dist" / "index.js"}')
    parser.add_argument('--cases', type=int, default=300)
    parser.add_argument('--seed', type=int, default=1)
    parser.add_argument('--jobs', type=int, default=os.cpu_count() or 4)
    parser.add_argument('--keep', type=Path, help='Directory to keep the repositories of differing cases in.')
    args = parser.parse_args()

    commands = (shlex.split(args.reference), shlex.split(args.candidate))
    counts = {'same': 0, 'known': 0, 'different': 0}
    outcomes: dict[str, int] = {}

    with ThreadPoolExecutor(args.jobs) as executor:
        seeds = range(args.seed, args.seed + args.cases)

        for result, description, outcome in executor.map(lambda seed: check_case(seed, commands, args.keep), seeds):
            counts[result] += 1
            outcomes[outcome] = outcomes.get(outcome, 0) + 1

            if result != 'same':
                print(f'[{result}] {description}')

    print(
        f'{args.cases} cases: {counts["same"]} same, {counts["known"]} known difference, '
        f'{counts["different"]} different'
    )
    print('Reference implementation: ' + '; '.join(
        f'{count} x {outcome}' for outcome, count in sorted(outcomes.items())
    ))
    return 1 if counts['different'] else 0


if __name__ == '__main__':
    sys.exit(main())
