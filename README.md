# ![wemogy logo](https://wemogyimages.blob.core.windows.net/logos/wemogy-github-tiny.png) Get Release Version (GitHub Action)

A GitHub Action to determine the next version by checking the commit history
for [Conventional Commits](https://www.conventionalcommits.org/) with support for hotfix changes.

## Usage

```yaml
- name: Clone repository
  uses: actions/checkout@v4
  with:
    fetch-depth: 0

- uses: wemogy/get-release-version-action@v4.3.2
  id: get-release-version
  with:
    prefix: "v"
    suffix: "NONE"
    reference-version-suffix: "NONE"
    bumping-suffix: "hotfix"
    only-bump-suffix: "false"
    create-tag: "true"
    git-username: "Your User"
    git-email: "you@example.com"
    mode: "semantic"

- run: echo ${{ steps.get-release-version.outputs.version }}
- run: echo ${{ steps.get-release-version.outputs.version-name }}
- run: echo ${{ steps.get-release-version.outputs.previous-version }}
- run: echo ${{ steps.get-release-version.outputs.previous-version-name }}
- run: echo ${{ steps.get-release-version.outputs.tag-created }}
```

### Requirements

The action is a JavaScript action (`node24`), it starts without pulling a container image.

- A runner that provides the `node24` runtime for actions. GitHub-hosted runners do; a self-hosted runner has to be recent enough to ship it.
- `git` on the `PATH` of the runner. The action uses the git of the runner for everything it does (reading tags and commits, creating and pushing the tag).
- The full history and all tags (`fetch-depth: 0`), as before.

### Inputs

| Input                      | Required                  | Default    | Description                                                                                              |
|----------------------------|---------------------------|------------|----------------------------------------------------------------------------------------------------------|
| `prefix`                   | `false`                   | `v`        | The prefix that should be prepended to the version.                                                      |
| `suffix`                   | `false`                   | `NONE`     | The suffix that should be appended to the version (e.g. `beta`). Use `NONE` for no suffix.               |
| `reference-version-suffix` | `false`                   | `NONE`     | The suffix that should be replaced with the value in `suffix` (e.g. `pre`). Use `NONE` for no suffix.    |
| `bumping-suffix`           | `false`                   | `hotfix`   | The suffix to append to the version (or increment if it already exists) if `only-bump-suffix` is `true`. |
| `only-bump-suffix`         | `false`                   | `false`    | Bump the `bumping-suffix` instead of the version if changes were detected.                               |
| `create-tag`               | `false`                   | `true`     | Create a git tag for the version and push it if a remote is configured.                                  |
| `git-username`             | If `create-tag` is `true` | `NONE`     | The username for creating the (annotated) git tag. Use `NONE` for no username.                           |
| `git-email`                | If `create-tag` is `true` | `NONE`     | The email address for creating the (annotated) git tag. Use `NONE` for no email address.                 |
| `mode`                     | `false`                   | `semantic` | The mode to use for determining the next version. Possible values: `semantic`, `hash-based`.             |

### Outputs

| Output                  | Description                                                 |
|-------------------------|-------------------------------------------------------------|
| `version`               | The next version, without the prefix.                       |
| `version-name`          | The next version, with the prefix.                          |
| `previous-version`      | The previous version, without the prefix.                   |
| `previous-version-name` | The previous version, with the prefix.                      |
| `tag-created`           | If any relevant changes got detected and a tag got created (or an already existing tag for the version got reused). |

## FAQ

### The version stopped incrementing — what's wrong?

If the version number stays the same, please check the following:

- The GitHub workflow **must** use `actions/checkout@4` with `fetch-depth: 0`. This ensures that the commit and tag history is fetched, which is necessary for determining the change level and the last version.
- At least one commit message **must** follow the [Conventional Commits](https://www.conventionalcommits.org/) specification and **must not** be of the level `chore`.
- Remove all tags from the repository that do not have the `Verified` badge.

### Which tag is the current version?

In `semantic` mode the current version is the tag with the **highest version** that matches the prefix and
suffixes, not the tag on the newest commit. A hotfix (`v1.2.3-hotfix.1`) counts as newer than the version it
fixes; the commit date only decides between tags of the same version. So a tag that was created by hand on an
older commit (for example by a GitHub release that tagged the head of the default branch) cannot make the next
release count from a lower version.

### The action failed with `fatal: tag 'vX.Y.Z' already exists` — what's wrong?

Older versions of the action failed when the tag for the computed version already existed. This happens when a
previous run already created the tag but the workflow failed afterwards and got re-run, or when a tag of
that name was created outside of the action.

The action now reuses the existing tag instead: it logs a warning, leaves the tag untouched and reports the
version with `tag-created` set to `true`, so the rest of the workflow can continue with the same tag.
Update to the latest version of the action if you still see this error.

### The action failed with `Cannot bump the suffix "hotfix": the tag … already exists and its suffix has no number to increment` — what's wrong?

The channel only bumps the suffix (`only-bump-suffix: true`) and its current version is a tag whose bumping suffix has no number, for example `v1.2.2-hotfix` instead of `v1.2.2-hotfix.1`. The action counts on from the number, so there is no next tag name it could use. Rename or delete that tag, or create the next tag (`v1.2.2-hotfix.1`) by hand.

Versions of the action up to 4.x (the container action) never finished in this case.

### Why did we implement sematic release by ourselves?

We had this issue, which finally led to the decision to implement the semantic release by ourselves:

> Release branch of stage (e.g. release-beta) is always creating hotfix versions.

#### How to reproduce

1. Ensure that all branches (`main`, `release`, `release-beta`) are in sync
2. Create a new commit `fix: hotfix` on the main branch
3. Push the commit to the main branch
4. Cherry-pick the commit to the `release-beta` branch
5. After a bit of waiting, merge from `main` into `release` ⇒ the correct version gets created
6. Merge from `release` into `release-beta` ⇒ a hotfix version gets created (this could be because the cherry-pick duplicated the commit: <https://www.atlassian.com/git/tutorials/cherry-pick#:~:text=git%20cherry%2Dpick%20is%20a,be%20useful%20for%20undoing%20changes.>)

- I can confirm by checking the history that there is a duplicated commit in the `release-beta` branch
- For me, the merge commit which is tagged to the newest version is the newest commit in the `release-beta` branch ⇒ I don't understand why the duplicated commit is an issue

#### What causes the issue?

1. `Semantic-Release` is checking the commit history for the latest full release version
   - Prints something like `algorithm.next_version: The last full release was 0.1.2, tagged as 'v0.1.2'`
2. `Semantic-Release` is fetching all commits that are reachable from the current branch, but not from the latest full release version
   - Using `git rev-list v0.1.2... --` to get the commits
3. The unreachable commits are basically in this case two types:
   1. The merge commits in the `release-beta` branch
   2. The cherry-picked commit in the `release-beta` branch

⇒ The issue is that the unreachable commits are from all time, not only from the last full release version.

## Development

The action is written in TypeScript (`src/`) and bundled into one file, `dist/index.js`, which is committed: GitHub runs a JavaScript action straight from the repository, without installing or building anything.

The Python implementation the action was ported from (`get_release_version_action/`, `Dockerfile`, `pyproject.toml`) is still in the repository as the reference: the tests run against both implementations to prove that they behave the same. It is not used by `action.yaml` any more.

### Install dependencies

Node.js 20 or newer and npm are needed (the action itself runs on Node.js 24).

```bash
# working directory: repository root
npm ci
```

### Build

```bash
# working directory: repository root
npm run build
```

> [!IMPORTANT]
> Commit `dist/index.js` together with every change in `src/`. The `Lint` workflow fails when the committed file is not the build of the committed sources.

The only runtime dependency is the `git` command line, all npm packages are development dependencies.

### Run linting and type checking

```bash
# working directory: repository root
npm run typecheck   # tsc, strict
npm run lint        # eslint
npm run check       # both
```

### Run the action locally

The entry point works in two ways: as a JavaScript action it reads the inputs from the `INPUT_*` environment variables that GitHub sets, and as a command line tool it takes the same inputs as `--name value` arguments (arguments win over the environment). It writes the outputs to the file in `GITHUB_OUTPUT`, if set.

```bash
# working directory: the git repository to get the version of
node /path/to/get-release-version-action/dist/index.js --create-tag false [--verbose] [...args]
node /path/to/get-release-version-action/dist/index.js --help
```

Exit codes: `0` on success, `2` if the arguments are rejected (unknown argument, unknown mode, missing value), `1` for every other error.

### Run the tests

The tests are written in Python (pytest) and need the dependencies of the Python implementation, see [below](#python-implementation-reference).

```bash
# with poetry shell
# working directory: repository root

# against the Python implementation
pytest tests

# against the TypeScript implementation (after `npm run build`)
GET_RELEASE_VERSION_ACTION_COMMAND="node $PWD/dist/index.js" pytest tests
```

The tests are isolated from the actual source code, because they are supposed to test the same interface that the action also uses.
They do not import the package: every run starts the action as a process in the directory of a test repository, passes the inputs as command line arguments and reads the outputs from the file in `GITHUB_OUTPUT`.

By default, the tests start the Python implementation of this repository (`get_release_version_action/app.py`).
To run the same tests against another implementation, set the environment variable `GET_RELEASE_VERSION_ACTION_COMMAND` to the command that starts it.
The command is split like a shell command line and the arguments of the action are appended to it. Use an absolute path: the tests run the command in the directories of their test repositories.

This means that the tests **must not** import anything from the source code or vice versa.

The implementations differ in one case on purpose: a bumping suffix without a number on a channel that only bumps the suffix (see the [FAQ](#faq)). The Python implementation never exits there, the TypeScript implementation fails with an error. `tests/e2e/test_suffix_without_number.py` covers it and is skipped for the Python implementation.

The `Test Action` workflow runs the tests against both implementations.

### Compare the implementations on random repositories

`scripts/differential_check.py` builds random repositories (commit messages, merges, tags of many shapes, remotes) and inputs, runs both implementations on copies of them and compares the exit code, the outputs, the tags and the git config:

```bash
# working directory: repository root
python3 scripts/differential_check.py \
    --reference "/path/to/venv/bin/python $PWD/get_release_version_action/app.py" \
    --candidate "node $PWD/dist/index.js" \
    --cases 500 --seed 1
```

Both commands are run in the directories of the generated repositories, so the paths in them have to be absolute. Without `--reference` and `--candidate`, the script compares the Python implementation (started with the Python that runs the script, which then needs its dependencies) with `dist/index.js`.

### Python implementation (reference)

This part of the project uses [poetry](https://python-poetry.org/docs/#installation) for dependency management.

#### Install dependencies

For development:

```bash
# working directory: repository root
poetry install --with dev
```

For production:

```bash
# working directory: repository root
poetry install --without dev
```

#### Add or update dependencies

```bash
# working directory: repository root
poetry add <dependency>[@^<version>] [--group dev]
poetry update [<dependency>[@^<version>]]
```

Some dependencies are missing type definitions (stubs) for mypy.
If mypy fails with a message that a `module is installed but missing library stubs or py.typed marker`, the stubs must be created for the packages.
These stubs can be generated by mypy, but the output code is not perfect.
This means that after each run of the generator, the stubs of the code used by our code **must** be checked and adjusted.

For a newly installed package, add a new command to the code block below and run it.
Then check the functions and classes used by our code.

For an updated package, run the command for the updated package **only** if the update has changed some of the functions or classes used by our code.
Again, check those functions and classes after you run the command.

```bash
# working directory: repository root
# command template: stubgen -o .mypy_stubs -p <package_name>
stubgen -o .mypy_stubs -p semantic_release
```

#### Activate the poetry shell

```bash
# working directory: repository root
poetry shell
```

#### Run the script

```bash
# with poetry shell
# working directory: the git repository to get the version of
PYTHONPATH=/path/to/get-release-version-action python3 /path/to/get-release-version-action/get_release_version_action/app.py [...args]
```

#### Run the Docker container

Build:

```bash
# working directory: repository root
docker build -t get-release-version-action:local -f Dockerfile .
```

Run:

```bash
# working directory: repository root
docker run get-release-version-action:local
```

#### Run linting and type checking

pylint and flake8 are used for linting / code style checking and mypy for static type checking, for the Python implementation and for the tests.

All tools are configured in the `pyproject.toml`.

```bash
# with poetry shell
# working directory: repository root
pylint get_release_version_action
flake8 get_release_version_action
mypy get_release_version_action

pylint tests/e2e
flake8 tests
mypy tests
```

> [!IMPORTANT]
> Source code and tests are isolated from each other and also need to be checked isolated from each other to prevent false warnings.
