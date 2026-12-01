# Contributing

## Test or report an issue

Try the [latest signed prerelease](https://github.com/brutal-sh/brutal/releases) on an Apple silicon Mac and choose a workflow from the release notes. If you hit a problem, [search existing issues](https://github.com/brutal-sh/brutal/issues) and add a reproduction to the matching issue, or [open a bug report](https://github.com/brutal-sh/brutal/issues/new?template=bug_report.yml). Include the app version, macOS version, what you expected, and the shortest steps that reproduce it. Use a sample file you can share publicly.

Use the [feature request form](https://github.com/brutal-sh/brutal/issues/new?template=feature_request.yml) for workflow improvements, [Brutal support](https://brutal.sh/help/#support) for questions, and the [security policy](SECURITY.md) to report a vulnerability privately.

Use the [privacy disclosure](https://brutal.sh/help/privacy/#usage-stats) when explaining usage sharing to testers. Release maintainers can find the candidate build and verification procedure in [Desktop setup](docs/DESKTOP.md#usage-stats).

## Where the rules live

- `CONTRIBUTING.md` (this file): setup, pull requests, validation, commits.
- [`AGENTS.md`](./AGENTS.md): repository map, cross-cutting conventions, and a `Guide` column pointing to the `AGENTS.md` inside each package or app domain. Read the root file and every guide on the path to the folder you change; coding agents pick them up the same way.
- [`packages/docs/development/`](packages/docs/development/): public explanations such as [architecture](https://openpencil.dev/development/architecture), [testing](packages/docs/development/testing.md), and the [roadmap](packages/docs/development/roadmap.md).

## Setup

```sh
git clone https://github.com/brutal-sh/brutal.git
cd brutal
git lfs install
git lfs pull
bun --version  # Match packageManager in package.json
bun install --frozen-lockfile
bun run build:packages
bun run dev:portless  # Local browser development at https://open-pencil.localhost
bun run dev           # Fixed http://localhost:1420 for Playwright, Tauri, and Dev Containers
bun run tauri dev     # Desktop app (requires Rust)
```

The first Portless run creates and trusts a local HTTPS certificate. Linked Git worktrees receive branch-prefixed URLs such as `https://fix-ui.open-pencil.localhost` and matching `https://fix-ui.mcp.open-pencil.localhost` MCP bridges with isolated ports and socket files, so concurrent servers do not compete for port 1420. Run `bunx portless doctor` if routing or certificate trust fails.

The repository also works in any [Dev Container](https://containers.dev/)-compatible tool: the container pins Bun, installs dependencies, and forwards port 1420; start with `bun run dev`. It covers the web editor, packages, CLI, and automated checks. Native Tauri development needs [Rust](https://rustup.rs/) and the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) on the host.

For macOS release builds with ad-hoc signing (no Apple Developer account, local testing only):

```sh
APPLE_SIGNING_IDENTITY=- bun run tauri build -c '{"bundle": { "createUpdaterArtifacts": false }}'
```

## Making a change

Fork the repository, branch from Brutal’s current `main`, and open a pull request against `brutal-sh/brutal:main`. If an issue names a release branch, use that branch as the base. To reproduce a prerelease from source, check out its Git tag in a separate worktree. On Apple silicon, `bun run build:macos-beta` uses the tagged `desktop/tauri.macos-beta.json` configuration for a locally signed build. Link the issue in your pull request and include the steps or focused check that verifies the fix.

The live-browser canvas prerelease is ahead of `main`. If you want to contribute to that area, use the [live-canvas development branch](https://github.com/brutal-sh/brutal/tree/codex/brutal-live-browser-presentation-qa) to reproduce current behavior and use the issue to coordinate the PR base.

Check OpenPencil and the owning Brutal package for an existing implementation first. When adapting an upstream fix, link the original change and preserve its license and attribution.

- Before adding a helper, type, component, state mechanism, parser, or test utility, inspect the owning folder, nearby implementations, existing dependencies, and tests. Reuse or extend the established mechanism; extract genuinely shared logic instead of introducing a parallel implementation.
- Keep package boundaries and public exports intact. Keep pull requests focused: no temporary scaffolding, unrelated refactors, or changelog claims not represented by the diff.
- For user-facing changes add a changelog fragment under `changes/<PR>/` instead of editing `CHANGELOG.md`, following `changes/README.md` and the rules in `AGENTS.md` (Documentation and changelog).
- Tests follow the [testing architecture](packages/docs/development/testing.md) and `tests/AGENTS.md`. Extend an existing `tests/engine/**` suite until its domain migrates; do not create a duplicate home.
- `.fig` fixtures in `tests/fixtures/` use Git LFS. Retrieve them before running fixture-dependent tests.

## Quality checks

Run the smallest local checks that verify your change. For documentation, check links and run `git diff --check`. For code, reproduce the affected workflow and run the relevant focused tests. Use the broader checks below when a change crosses package boundaries or shared behavior.

```sh
bun run check        # lint, type checks, architecture, docs, package, duplication, and tooling checks
bun run format       # oxfmt with import sorting
bun run test:unit    # bun:test engine/unit suite (test:unit:quick for the fast parallel loop)
bun run test         # Playwright browser E2E and visual regression
```

## Pull requests

Pull requests must be reviewable without guessing the author's intent.

### PR title

- Write the title in English.
- Be specific about the actual change; avoid vague titles such as `fix`, `update`, `some fixes`, `changes`, or `WIP`.
- Use Conventional Commits, for example `fix: handle empty exports` or `docs: clarify CLI setup`. The exact `Release vX.Y.Z` and `Release vX.Y.Z-beta.N` release-title exception is preserved. See [Commit messages](#commit-messages) for validation commands.

### PR body

- Follow the PR template and keep its headings. Use one short Summary paragraph for the problem, why it matters, and the outcome. Use What changed for one to three meaningful implementation details, not a repeated summary or a file-by-file inventory.
- Write concrete, direct prose. Avoid promotional claims, filler, decorative emojis, and unnecessary tables. Add a small example when the behavior is otherwise hard to explain; keep lengthy logs or design notes in linked material.
- Document commands actually run and their results, such as `bun run check`, targeted tests, or docs-only review. State relevant checks not run and why, and note whether a changelog entry is needed. Do not present planned validation as completed.
- Complete the AI assistance section. If an LLM materially helped create or modify the PR, list the model names you know. Write `None` otherwise. This is review context, not authorship attribution; prompts and transcripts are not required.
- Keep the body primarily in English. Code identifiers, file paths, logs, error messages, and short quoted examples may use their original language.

### Stacked pull requests

A stack is a chain of pull requests. The bottom one targets `main`, and each following pull request targets the branch below it.

- Manage stacks with [`gh stack`](https://github.com/github/gh-stack) (`init`, `add`, `submit`, `sync`; add `--remote origin` with several remotes); a stacked pull request's base cannot be edited.
- When `main` or a lower branch moves, rebase the layers (`gh stack rebase` or the pull request's Rebase button) and update your own branches with `--force-with-lease`.
- Keep each layer independently reviewable and explain its dependency in the pull request.

### Reviewability

Do not submit placeholder PRs. Remove template comments before opening a PR. Do not leave dangling issue references such as `Fixes #`, `TODO`, `TBD`, empty headings, unfilled sections, or similar unfinished text.

CodeRabbit may flag PR description or readability issues for maintainers to review. Missing template sections or validation details are normal review feedback; they are not, by themselves, a personal judgment on the contributor. Maintainers may close PRs manually when they are clearly automated, not written in English, unrelated to the project, or impossible to review without substantial guesswork. If you are unsure how to fix something, please open a detailed issue instead of submitting a placeholder PR.

## Licensing

A contribution is licensed under the license of the files it changes, as [`REUSE.toml`](./REUSE.toml) maps them: MIT for most of the repository, and Apache-2.0 for OpenPencil Cloud's server, relay, administration, and the pages it serves (section 5 of the Apache License). New files under those paths take the same license.

## Commits

### Attribution

AI-assisted contributions are welcome. Credit human collaborators in commit authorship and `Co-authored-by` trailers; don't add AI assistants as co-authors or append tool-generated promotional signatures. Record AI assistance in the PR's existing AI assistance section instead. Preserve human attribution and required third-party notices.

The committed `.claude/settings.json` disables Claude Code's automatic commit/PR attribution and session links. Other tools should follow the same policy. This does not prohibit AI use, ordinary discussion of tools, or legitimate maintenance-bot workflows.

The Commit messages check flags known AI co-author identities in newly introduced commits, including merge and release commits. If it flags an automatically added trailer, remove only that trailer using the amendment guidance below; keep human credits and the PR disclosure. Unknown identities and promotional prose remain subject to normal review. Existing base-branch history is not rewritten.

### Commit messages

The **Commit messages** CI job checks every commit introduced by a PR, including docs-only PRs. It does not lint existing base-branch history or GitHub's synthetic merge commit. The aggregate CI result requires this job to pass.

Use `type(optional-scope): short description`, for example `fix(MCP): preserve connection settings`. Scope a change that stays within one package or product area, named as its folder (`fig`, `core`, `canvas`, `cloud`) or product (`MCP`, `CLI`); leave a change that spans several unscoped. Allowed types are `feat`, `fix`, `refactor`, `perf`, `docs`, `test`, `build`, `ci`, and `chore`. Keep subjects short, imperative, and narrowly scoped; explain rationale in the body. Keep headers within 100 characters and omit a trailing period. Product names retain their casing (DOM/CSS, HTML, JSX, Tailwind, Kiwi, `.fig`, MCP, CLI, AI, ACP, i18n); bodies and footers may contain long lines. Release commits use exactly `Release vX.Y.Z`, or `Release vX.Y.Z-beta.N` for a pre-release.

PR titles follow the same convention because GitHub uses them as merge subjects. The separate **PR title** workflow checks new and updated PRs, including title edits, without rerunning the full CI suite. Title validation disables commitlint's default merge/revert exceptions. Release titles and commits retain the exact `Release vX.Y.Z` (or `-beta.N`) convention.

Commit-range validation retains commitlint's default merge/revert exceptions, but they are not a naming convention. Preserve the validated PR title when merging via CLI/API (`gh pr merge --subject` must use it), and use explicit conventional subjects for branch updates, for example `chore: merge main into my-branch`. Do not rewrite published history solely to normalize messages. These checks validate structure and known AI co-author identities, not whether a description is meaningful or the type is appropriate.

```sh
bun run check:commits --last
bun run check:commits --from origin/main --to HEAD --verbose
printf '%s\n' 'fix(MCP): preserve connection settings' | COMMITLINT_PR_TITLE=1 bun run check:commits
```

If a message fails, use the reported rule and commit subject to locate it. Amend your latest commit with `git commit --amend`, or use an interactive rebase for earlier commits on your PR branch. Coordinate before rewriting a shared branch. No local Git hooks are installed automatically; CI is the enforcement point.
