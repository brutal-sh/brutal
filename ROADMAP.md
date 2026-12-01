# Roadmap

## Current work

The [0.17.0-beta.1 prerelease](https://github.com/brutal-sh/brutal/releases/tag/v0.17.0-beta.1) is available for Apple-silicon Macs through GitHub Releases. The immediate priority is protecting linked component children during file open, editing, save, and recovery. Live-canvas development follows the core local design workflow, including independent browser layers, editable drag, worktree previews, controlled source write-back, and capacity. [Release evidence](docs/ACCEPTANCE.md#apple-silicon-prerelease-0170-beta1) · [Work tracking](docs/TRACKING.md)

## Long-term scope

Terminal condition: full functional parity excluding subscriptions/licensing; no claim of parity before real behavior checks.

1. Evidence: REA/Hopper identity, read-only UI observation, official feature/schema inventory.
2. Base selection: evaluate licensed open-source engines against the feature matrix before custom implementation.
3. Editable local document, shape/text tools, selection/transform, history, layers, persistence/export.
4. Hierarchy, frames/flex layout, vectors, typography, styles, images, components/libraries, variables/themes.
5. Document interoperability, graphics/PDF/HTML export, slides/presentation.
6. AI providers/local models, tool calling/MCP, sessions, scoped permissions and recovery.
7. Browser/reference import, code workflow, sharing equivalent, desktop integration and packaging.
8. Execute parity acceptance suite, data-loss/error tests, keyboard/accessibility and performance checks.

See docs/FEATURES.md for evidence and docs/TRACKING.md for work identifiers. Not all rows are implemented.
