"""
Run the action as a black box.

The tests do not import the implementation. They start it as a process, the same way the container of the
action does (``entrypoint.sh``): in the directory of the repository, with one command line argument per input
(``action.yaml``) and the path of the output file in ``GITHUB_OUTPUT``. So the same tests can run against another
implementation of the action: set ``GET_RELEASE_VERSION_ACTION_COMMAND`` to the command that starts it.
"""
from __future__ import annotations

import logging
import os
import shlex
import signal
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

__all__ = [
    'ACTION_COMMAND_ENV',
    'ActionError',
    'ActionInputs',
    'ActionOutputs',
    'ActionResult',
    'get_created_tag_names',
    'reset_created_tag_names',
    'run_action',
    'run_action_cli'
]

ACTION_COMMAND_ENV = 'GET_RELEASE_VERSION_ACTION_COMMAND'
"""
The environment variable with the command that starts the action, split like a shell command line
(e.g. ``node /path/to/dist/index.js``). The arguments of the action are appended to it.
Defaults to the Python implementation of this repository.
"""

ACTION_TIMEOUT_SECONDS = 60
"""A run of the action that takes longer is killed and fails the test (``subprocess.TimeoutExpired``)."""

REPOSITORY_ROOT = Path(__file__).resolve().parents[3]

logger = logging.getLogger('wemogy.get-release-version-action.tests.action')

_created_tag_names: dict[Path, list[str]] = {}
"""The tags that the runs of the action created, by repository directory, in the order they were created in."""


@dataclass(frozen=True, kw_only=True)
class ActionInputs:
    """The inputs of the action (see ``action.yaml``). ``None`` is passed as ``NONE``."""
    prefix: str = 'v'
    suffix: str | None = None
    reference_version_suffix: str | None = None
    bumping_suffix: str = 'hotfix'
    only_bump_suffix: bool = False
    create_tag: bool = True
    git_username: str | None = None
    git_email: str | None = None
    mode: str = 'semantic'

    def to_cli_arguments(self) -> list[str]:
        """Convert the inputs into the command line arguments that ``action.yaml`` passes to the container."""
        return [
            '--prefix', self.prefix,
            '--suffix', _optional(self.suffix),
            '--reference-version-suffix', _optional(self.reference_version_suffix),
            '--bumping-suffix', self.bumping_suffix,
            '--only-bump-suffix', _boolean(self.only_bump_suffix),
            '--create-tag', _boolean(self.create_tag),
            '--git-username', _optional(self.git_username),
            '--git-email', _optional(self.git_email),
            '--mode', self.mode
        ]


@dataclass(frozen=True, kw_only=True)
class ActionOutputs:
    """The outputs of the action (see ``action.yaml``)."""
    version: str
    version_name: str
    previous_version: str
    previous_version_name: str
    tag_created: bool

    @classmethod
    def from_github_output(cls, raw_outputs: dict[str, str]) -> ActionOutputs:
        """Convert the parsed content of the ``GITHUB_OUTPUT`` file into the outputs."""
        tag_created = raw_outputs['tag-created']

        if tag_created not in ('true', 'false'):
            raise ValueError(f'Expected output "tag-created" to be "true" or "false", but got "{tag_created}".')

        return cls(
            version=raw_outputs['version'],
            version_name=raw_outputs['version-name'],
            previous_version=raw_outputs['previous-version'],
            previous_version_name=raw_outputs['previous-version-name'],
            tag_created=tag_created == 'true'
        )


@dataclass(frozen=True, kw_only=True)
class ActionResult:
    """What a run of the action left behind."""
    exit_code: int
    log: str
    """Everything the action printed (stdout and stderr)."""

    github_output: str | None
    """The content of the ``GITHUB_OUTPUT`` file after the run, ``None`` if the run got no such file."""

    created_tag_names: list[str]
    """The tags that exist in the repository after the run, but did not before."""

    @property
    def raw_outputs(self) -> dict[str, str]:
        """The ``name=value`` lines of the ``GITHUB_OUTPUT`` file."""
        lines = (self.github_output or '').splitlines()
        return dict(line.split('=', 1) for line in lines if '=' in line)

    @property
    def outputs(self) -> ActionOutputs:
        """The outputs of the action."""
        return ActionOutputs.from_github_output(self.raw_outputs)


class ActionError(Exception):
    """Raised by :func:`run_action` when the action exits with a non-zero exit code."""

    def __init__(self, result: ActionResult) -> None:
        super().__init__(f'The action exited with exit code {result.exit_code}:\n{result.log}')
        self.result = result


def _optional(value: str | None) -> str:
    return 'NONE' if value is None else value


def _boolean(value: bool) -> str:
    return 'true' if value else 'false'


def _get_command() -> tuple[list[str], dict[str, str]]:
    """Get the command that starts the action and the environment variables it needs."""
    command = os.environ.get(ACTION_COMMAND_ENV, '').strip()

    if command:
        return shlex.split(command), {}

    # The Python implementation, started like in entrypoint.sh (the Dockerfile sets PYTHONPATH to the directory
    # that contains the package).
    python_path = os.pathsep.join(filter(None, [str(REPOSITORY_ROOT), os.environ.get('PYTHONPATH')]))

    return (
        [sys.executable, str(REPOSITORY_ROOT / 'get_release_version_action' / 'app.py')],
        {'PYTHONPATH': python_path}
    )


def _get_tag_names(cwd: Path) -> set[str]:
    """Get the names of all tags of the git repository in ``cwd``."""
    process = subprocess.run(
        ['git', 'for-each-ref', '--format=%(refname:strip=2)', 'refs/tags'],
        cwd=cwd,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        check=False,
        text=True
    )
    return set(process.stdout.splitlines())


def _run_process(command: list[str], cwd: Path, env: dict[str, str]) -> tuple[int, str]:
    """
    Run the command and return its exit code and everything it printed (stdout and stderr).

    The command gets its own process group. When it does not exit in time, the whole group is killed, so that
    a process started by the command (the action behind a launcher, a git command) does not keep changing the
    test repository, or keep the output pipe open, after the test failed.

    :raises subprocess.TimeoutExpired: If the command does not exit within ``ACTION_TIMEOUT_SECONDS``.
    """
    with subprocess.Popen(
        command,
        cwd=cwd,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        start_new_session=True
    ) as process:
        try:
            log, _ = process.communicate(timeout=ACTION_TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired:
            if sys.platform == 'win32':
                process.kill()
            else:
                os.killpg(process.pid, signal.SIGKILL)

            process.communicate()
            raise

        return process.returncode, log


def get_created_tag_names(path: Path) -> list[str]:
    """Get the tags that the runs of the action created in the repository in ``path``, oldest first."""
    return list(_created_tag_names.get(path.resolve(), []))


def reset_created_tag_names(path: Path) -> None:
    """Forget the tags that earlier runs of the action created in the repository in ``path``."""
    _created_tag_names.pop(path.resolve(), None)


def run_action_cli(
        *arguments: str,
        cwd: Path | None = None,
        env: dict[str, str] | None = None,
        github_output: str | None = ''
) -> ActionResult:
    """
    Start the action with the given command line arguments and wait for it to exit, whatever the exit code is.

    :param arguments: The command line arguments, passed as they are.
    :param cwd: The directory to run the action in. Defaults to the current directory, which is the directory
        of the test repository that was created last.
    :param env: Environment variables to set in addition to the ones of the test process.
    :param github_output: The content of the ``GITHUB_OUTPUT`` file before the run. ``None`` runs the action
        without that file and without the environment variable.
    :raises subprocess.TimeoutExpired: If the action does not exit within ``ACTION_TIMEOUT_SECONDS``.
    """
    cwd = (cwd or Path.cwd()).resolve()
    command, command_env = _get_command()
    process_env = {**os.environ, **command_env, **(env or {})}
    process_env.pop('GITHUB_OUTPUT', None)

    tag_names_before = _get_tag_names(cwd)

    with tempfile.TemporaryDirectory() as output_directory:
        output_file = Path(output_directory) / 'github_output'

        if github_output is not None:
            output_file.write_text(github_output, encoding='utf-8')
            process_env['GITHUB_OUTPUT'] = str(output_file)

        exit_code, log = _run_process([*command, *arguments], cwd, process_env)

        written_output = output_file.read_text(encoding='utf-8') if github_output is not None else None

    created_tag_names = sorted(_get_tag_names(cwd) - tag_names_before)
    _created_tag_names.setdefault(cwd, []).extend(created_tag_names)

    logger.info('Action exited with exit code %s:\n%s', exit_code, log)

    return ActionResult(
        exit_code=exit_code,
        log=log,
        github_output=written_output,
        created_tag_names=created_tag_names
    )


def run_action(inputs: ActionInputs, cwd: Path | None = None) -> ActionOutputs:
    """
    Run the action with the given inputs and return its outputs.

    :raises ActionError: If the action exits with a non-zero exit code.
    """
    result = run_action_cli(*inputs.to_cli_arguments(), cwd=cwd)

    if result.exit_code != 0:
        raise ActionError(result)

    return result.outputs
