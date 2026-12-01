# Execution evidence

Full parity is open. A source implementation, unit check, build, and user workflow establish different things. This ledger records only observed outcomes and the scope of each observation.

## Apple-silicon prerelease 0.17.0-beta.1

The [published build](https://github.com/brutal-sh/brutal/releases/tag/v0.17.0-beta.1) is from source tag `v0.17.0-beta.1` (`0b4227155`). The signed app ran in an isolated macOS 27.2.1 guest. The release replay covered two independent live browser layers after save and restart, editable browser-element drag with Undo and Redo, linked PNG save and reopen, and cold open and first zoom on an 83 MB design. The guest used substitutes for unavailable fonts.

A separate test of the published source reproduced an authored-child loss in a linked Pen 2.26 component instance. The release notes identify the affected files. A development branch [file-open guard](https://github.com/brutal-sh/brutal/pull/5) has passed focused format checks. Signed verification and editable round-trip support for this case remain open.

## Primitives focus and compact icon structure — 2026-11-04

- Primitives initially focuses Rectangle while retaining the remembered checked Icon. Arrow
  navigation and Escape/trigger return execute without selecting a tool or editing. Move/Scale
  retains selected-radio focus, customized Star stays checked, and mobile behavior is retained.
- A fresh target-bound REA screenshot of actual Pen's owned legacy-icon fixture confirms Icon
  below Fill and no compact Stroke, Flow row or Clip content. Open Pen follows that structure;
  Advanced retains its original controls/order, and ordinary/mixed frame controls retain their
  workflows. The reference screenshot qualifies the shown state; the truncated accessibility
  tree includes hidden tabs and is not accepted as active-inspector labels or focus evidence.
- Final 49 Chromium/WebKit workflows pass, including compact/Advanced return with unchanged
  selected-node data. The 3.6s isolated native journey asserts initial Rectangle focus, checked
  Icon, arrow/Escape/trigger return, section order, absent frame-only controls and the existing
  Save/Recents round trip. Both native screenshots are visually inspected at matching logical
  window size1496×933. Fill content, glyph/family selectors, tool/header glyphs and exact whole
  inspector pixels remain different and OPEN.
- Earlier valid19 and31 runs and the22-pass/two-fixture-failure run retain their scope; the
  initial exact accessible-name probe and native browser-only-alias import are invalid setup
  evidence. Source-only review finds no defensible regression. Source/Vue/test types, scoped
  lint, architecture and docs/changelog checks pass. Normal/test bundles are81.25/87.75MiB;
  normal strict signature and frontend/binary test-hook exclusion pass. Main installation and
  user data remain untouched. See [tool flyout evidence](TOOL-FLYOUT-PARITY.md) and
  [reference provenance](PEN-REFERENCE.md).

## Editable icon saving continuation — 2026-11-04

- Unedited 24px Lucide icons now write as named editable icons, preserving their uniform
  color. Changed geometry, child content, unsupported paints, options, sizes, libraries and
  missing drawing baselines are refused without mutating the graph. This supersedes the
  blanket icon refusal recorded in the earlier placement entry.
- The separate float32 drawing baseline catches fractional point and stroke-weight edits
  that the resize-tolerant glyph indicator misses. A fractional FIG round trip retains its
  baseline and remains exportable after normalizing equivalent file defaults. Independent
  review reproduces the original rounding defect, then passes 25 checks/61 assertions after
  correction, with no further defensible finding.
- Executed: 146 related owner checks/475 assertions and 13 browser workflows, including actual
  Save download and File Open in Chromium/WebKit. The 2.2s native journey places the real
  provider heart, saves a changed tint, closes and reopens it through Recents, observes editable
  controls and clean state, and confirms saved bytes remain unchanged after reopening.
- Native path selection uses the save API, color setup dispatches the real field's change
  event, and Save uses the native menu subscriber. OS picker and physical keyboard replacement
  remain unqualified. Earlier driver replacement and stale-element failures retain their
  status. Whole icon/design parity, other families/sizes/options, older metadata and exact
  paired pixels remain open. See [tool flyout parity](TOOL-FLYOUT-PARITY.md).
- Current source/Vue/test types, scoped lint, architecture and docs/changelog checks pass.
  The 87.75MiB isolated test and 81.25MiB normal bundles are built; normal strict signature
  verification and frontend/binary test-hook exclusion pass. The installed main app and user
  data remain untouched.

## Icon placement continuation —2026-11-04

- Actual Pen's Icon radio arms without editing and places a centered white24×24 Lucide heart
  named “Icon,” then returns to Move. The native box center matches the delivered point.
  Its seven-entry default Primitives catalog and remembered Icon choice are observed.
- Forty-eight owner checks/140assertions pass, including the reproduced stale-parent/page and
  inherited-slot ownership cases. Nineteen browser workflows pass; existing picker/swap/recolor
  and customized Star creation remain exercised alongside the new placement/cancellation paths.
- The139.3s physical native journey checks arming, real glyph loading, delivered-pointer center,
  one-shot tool behavior, Undo/Redo subtree IDs, seven-entry remembered menu and cancellation.
  The screenshot is inspected and input file bytes remain unchanged. A separate earlier native
  observer misses pointer delivery on the canvas rather than its parent input surface.
- An independently authored legacy icon document opens in actual Pen with editable icon fields.
  Open Pen's existing `.pen` writer still refuses icon metadata, so editable-icon Save/reopen,
  exact Icon inspector/tool glyph, menu focus and offline behavior remain OPEN. Detailed receipts
  and earlier failed runs are in [tool flyout parity](TOOL-FLYOUT-PARITY.md).
- Source/Vue/test types, scoped lint, architecture, docs/changelog and staged secrets pass.
  The87.75MiB test and81.25MiB normal packages are built; normal strict signature and
  frontend/executable native-test-hook exclusion pass. Main installation and user data remain untouched.

## Compact flex inspector continuation —2026-11-04

- Actual Pen on the identical owned fixture and its shipped resources establish the compact
  alignment points/square/distribution bars, selected blue,9px sublabels,24px radio rows and
 6px Padding-to-Dimensions spacing, detailed in [inspector parity](INSPECTOR-PARITY.md).
- Seventeen Chromium/WebKit layout workflows pass. The first native run fails selected color;
  the shared compound slot correction passes an assert-based class merge check and a separate
 90.7s physical native journey. Seven single/multiple, fixed/distributed, vertical/horizontal
  and individual-padding stages measure actual rendered geometry and color. Native screenshots
  are inspected; owned source bytes remain unchanged. The failed receipt is retained separately.
- This qualifies the measured compact geometry and selected states. Backgrounds, exact glyphs,
  mixed orientations, hover pixels, disabled/light states and whole-product parity remain open.
- The87.75MiB isolated package and81.25MiB normal package are built. Normal strict signature
  verification and both frontend/executable native-test-hook exclusion scans pass. Main
  installation, profiles, credentials and recovery remain untouched.

## Selection wrapping continuation —2026-11-04

- Actual Pen native probes and owned Save As copies establish unrotated vertical/horizontal
  flow, nonnegative average spacing, numbered frames, cross-axis Fill for matching bounds,
  retained Hug for unequal child frames, and empty selection after Undo. The detailed cases
  and the unresolved rotated-state divergence are in [inspector parity](INSPECTOR-PARITY.md).
- Thirty owner checks/205assertions pass, including existing portable/Slot behavior, nested
  Undo/Redo and the development-server watcher. Seventeen Chromium/WebKit wrapper, multi-layout
  and canvas workflows pass without snapshot updates. The new two-axis baseline is visually
  inspected. Source/Vue/test types, scoped lint and architecture pass.
- The146.6s native journey physically opens/selects/wraps, performs wrapping Undo/Redo,
  changes width80→120 with both Fill children following, performs resize Undo/Redo, saves,
  closes and reopens through Recents. Presented canvas gates run at both open boundaries.
  Reopened geometry and unchanged saved bytes are asserted; the screenshot is inspected.
- Earlier browser receipts remain separate: the first six-workflow run has a cold-start
  timeout and five over-specific bare-Fill export assertions; the latter are corrected to
  accept valid numeric fallbacks without changing export. Two later17-workflow runs each
  have16 passes/one cold-start failure. Removing concurrent types does not resolve startup.
  Vite's documented entry warmup passes the focused two-engine probe, then the full17 run
  at the original timeouts. No startup-controller product code is changed.
- The87.75MiB isolated build and81.25MiB normal bundle are built; normal strict signature
  verification passes. Main installation, profiles, credentials and recovery remain untouched.
  Rotated wrapping, exact inspector pixels, other menus/screens and full parity remain open.

## Multi-frame layout continuation —2026-11-04

- Actual Pen's child-position fields establish Space Around with retained gap12.5 at Y21/59
  in the owned160×100/padding12 fixture. Open Pen's two-axis reproduction fails before the
  shared layout correction and passes afterwards. The gap remains saved; generated-frame
  minimum-spacing behavior is retained. Pen's HTML exporter still emits that retained gap.
- Seventy-two owner checks/288assertions and12 browser workflows pass. The corrected canvas
  snapshot shows both orientations and is visually inspected. The broader run records37
  passes/one canvas-startup timeout; a separate four-workflow run passes the affected corner
  and multi-padding binding cancellation/history paths in both engines. No38-pass run is claimed.
- The304.7s native accessibility journey requires presented open/reopen, executes gap,
  distribution, alignment, paired/side padding and history, then saves/closes/reopens and
  checks mixed selection and unchanged saved bytes. The inspector screenshot is inspected.
  Earlier presentation/focus setup failures remain separate. Two browser-engine checks
  confirm preparation waits for a paused presentation and clears when frames resume; no
  loader code is changed. Source/Vue/test types, lint(existing warnings), architecture and
  final docs/changelog pass. The87.75/81.25MiB test/normal packages build; the normal package
  passes strict signature verification and excludes native test hooks in assets and executable.
  Exact panel/interactive-overlay pixels and full parity remain open. See INSPECTOR-PARITY.md.

## Multi-selection authored Hug —2026-11-03

- Actual Pen Save As establishes deferred Hug intent on rectangles/freeform frames and fixed
  text growth, while its flex frames resize. Importing Open Pen's64×54 output into actual Pen
  shows both Hug axes correctly. The earlier eligible-only interpretation is rejected.
- Thirty Chromium/WebKit inspector/corner/Hug workflows and135 owner checks/552assertions pass,
  including deferred intent, mixed states, Undo/Redo, save/reopen and the reproduced ratio-edit
  metadata conflict. Portable sizing setter and unsupported ratio-export refusal stay intact.
- Physical native File Open/select/Hug/Undo2/Redo2/Save/Close/Recent reopen executes. Mixed
  freeform/flex intent and an eight-root four-type action preserve dimensions; one Undo restores
  metadata and text growth to clean history. Post-reopen checks leave saved bytes unchanged.
  The screenshot is inspected. The journey passes in191.6s. The normal81.25MiB package builds,
  passes strict signature verification and contains no native test hooks. Multi-frame
  gap/padding/alignment and full parity remain open.

## Compact multi-selection header —2026-11-03

- Actual Pen uses an overlapping-square icon, regular11px count,24px icon slot and a40px
  header with12px left inset; collapse is its only header action. Open Pen's compact header
  uses those measurements; Advanced retains its mask/Boolean actions.
- Twenty-six Chromium/WebKit inspector/corner journeys pass. Physical native File Open,
  two-layer selection, measured header, collapse/expand, Advanced mask action and return to
  compact execute without document, history, selection or source-byte changes. The header is
  visually inspected. Whole inspector parity remains open.
- Newly observed reference gaps remain explicit: selected stacks expose alignment/gap/padding
  and Hug controls, and add-layout preserves spacing with a fixed cross axis. These behaviors
  are not qualified by the header change.

## Local HTML history —2026-11-03

- Actual Pen records the owned exported HTML beside webpages; selecting that entry restores
  its file address. Open Pen's103.7s physical native journey exports HTML, recalls it in the
  same and a new document, reports an unavailable renamed file, and removes only that file
  entry while retaining the owned web visit. Source bytes, selection and versions stay unchanged.
- Seventy-three browser owner checks/292assertions and11 compiled browser-policy checks pass.
  History stores locators; recalling a file rechecks its canonical visible regular HTML path
  and existing filesystem deny rules. Typed addresses remain web-only. Exact history pixels,
  other failure states and whole-product parity remain open. Separate dedicated test-app
  write565ms/read840ms processes retain the visit, refuse direct file navigation after restart
  and reauthorize through history with4,737,299 expected background pixels. Three existing
  native web-history workflows pass in40.8s. Normal-build restart stays open.

## HTML file cache reload —2026-11-03

- Open Pen's108.8s physical native journey exports relative-image HTML, changes the owned
  output and image, then executes More/Empty Cache and Reload without a website-data dialog.
  The capture changes from red/green to blue/yellow and the new body background. Closing
  returns to the unchanged design, selection and version.
- The native command rejects a different web page and an unregistered existing HTML file.
  Seventy-one browser owner checks/283assertions and11 compiled policy checks pass. The file
  branch rechecks URL/loading/navigation generation immediately before WebKit revalidation;
  it never enters website storage/cookie removal. A separate809ms native website regression
  clears only current-origin stores and related cookies, rejects a stale target and retains
  the other origin’s storage.
- Actual Pen's file menu closes without a prompt, but changed reference pixels are not
  observed. Its owned output is restored byte for byte. Cache-refresh equivalence, file
  history/restart and whole-product parity remain open.

## HTML preview file actions —2026-11-03

- Actual Pen reveals the owned HTML export selected in Finder and opens it in Brave through
  its file-page controls. Open Pen's239.1s physical native journey executes both handoffs,
  closes only its new Finder window and Brave tab, then returns to the editor.
- The preview captures both checker colors and the frame background. Source bytes, selection
  and document version remain unchanged; no ZIP or copied assets appear. Native commands
  reject an HTTP URL and an existing, unregistered HTML file before any external handoff.
- Seventy browser owner checks/282assertions and11 compiled browser-policy checks pass.
  File-specific cache, history, restart and exact menu pixels remain open. See
  [inspector parity](INSPECTOR-PARITY.md).

## Standalone HTML body background —2026-11-03

- Ten actual-Pen owned exports qualify the one-frame/first-visible-opaque-solid body rule;
  rectangle, empty, gradient, translucent-first and multi-root exceptions are recorded.
  Preferences and the incidental owned-fixture nudge are restored without changing source files.
- Both styles execute in owner checks and rendered Chromium/WebKit previews. A49.6s physical
  native export/preview/Close check captures4,708,656 frame-background pixels and both checker
  colors, with source bytes/selection/version unchanged. The page is visually inspected.
- Initial browser missing-module failure is retained and attributed to overlapping package
  rebuilding; the stable-output repeat is recorded separately. Additional root/paint cases,
  exact page pixels and whole-product parity remain open. See [inspector parity](INSPECTOR-PARITY.md).

## Browser async validation —2026-11-03

Full lint now passes with existing warnings after nine typed findings are corrected. Request
revisions retain disposal/stale-response protection;70 browser owner checks/282assertions execute,
including disposal during decoding and a late picker error. Separate rebuilt native processes
execute fresh first/subsequent editor-menu backdrop pixels (2s) and picker/selected capture/editable
subtree import (4.7s). Source/Vue/test types and architecture pass. These isolated native runs do
not qualify the previously failed shared-worker batch or whole-product parity.

## HTML image paths and settings —2026-11-03

- Actual Pen relative/absolute image exports refer to original resources without copied files or
  ZIPs. Open Pen desktop executes all three modes through physical native export/preview/Close.
  Relative, independent88.4s absolute and35.3s embedded captures contain both checker colors;
  source bytes, selection and version remain unchanged. The earlier repeated observer's stale
  later counters are not used as qualification.
- Source identity follows each image paint through same-byte fill/stroke use, removal, reordering
  and deep copying. Literal-percent folder names and stale/nonlocal-source fallback are checked.
  The native settings popup is visually inspected against measured reference dimensions and order.
- Exported body background, broader image/interchange cases, OS clipboard, remaining browser
  states and full parity remain open. See [inspector parity](INSPECTOR-PARITY.md).

## Automatic internal HTML preview —2026-11-03

- The213.1s physical native export/open/pixel-inspection/Close journey preserves document
  version and selection; the raw capture contains both selected fixture colors.
- The179.4s native journey executes file Reload, picking, selected import with a retained
  120.5×80.75 child, native Undo, full390×844 Phone import, Undo to clean state and an unchecked
  preview export. Authorization IPC, filesystem IPC and an adjacent text-file fetch are
  refused in the owned file-page probe. Source design bytes remain unchanged.
- A126.3s native receipt regression executes HTML Ask where/Cancel/chosen Save and121×81 PNG
  Save. Eighty-five browser/export domain checks/304assertions,11 compiled browser-policy
  checks and16 Chromium/WebKit HTML journeys pass. Earlier native failures remain recorded.
- A20.5s separate unsaved-design Save/Cancel check with preview enabled leaves the browser
  closed, source identity null and selection/version unchanged. Its native screenshot is inspected.
- Loose/absolute assets, ZIP preview, exact settings, additional file-page menu/history/restart
  states and full parity remain open. See [inspector parity](INSPECTOR-PARITY.md).

## Code export destinations —2026-11-03

- Sixteen Chromium/WebKit HTML journeys pass with document-based filenames;18 file delivery,
  bundle and canonical watcher-owner checks/41assertions pass.
- The81.8s physical native journey executes automatic adjacent export over stale owned HTML,
  refusal of an owned link to the source, Ask where enabled, default Save filename, Cancel
  and chosen Save. Selection/version and original source bytes remain unchanged. A32.3s
  separate native unsaved-design journey executes Save fallback and Cancel with a null
  source identity retained. Native screenshots are inspected.
- The initial native permission failure and unrelated stale legacy watcher expectation remain
  recorded; scopes are unchanged. Automatic internal-browser opening, absolute/loose asset
  delivery, exact settings pixels and full parity remain open. See [inspector parity](INSPECTOR-PARITY.md).

## Multi-selection Code —2026-11-03

- Sixteen Chromium/WebKit journeys execute selected-root HTML output with both styles,
  fragment/scaffold and layer annotations, rendered external ZIP output, unchanged design
  state and single-layer regression coverage. Copy HTML is checked at a mocked browser
  clipboard boundary; native OS clipboard delivery remains open.
- A61.5s physical native journey executes File Open, two-layer selection, Export HTML
  and Save. The1198-byte file has both selected named roots, excludes the third, and
  preserves the260.25×80.75 wrapper and individual fractional geometry. Document version,
  selection and clean state remain unchanged; the final native screenshot is inspected.
- The preceding native run saves the correct output but fails its final manual-inspection
  timeout. Both logs remain private. The repeat captures its screenshot before exit.
  Ask where/default destination/filename, automatic internal browser opening, OS clipboard and
  exact settings pixels are not qualified by this unit. See [inspector parity](INSPECTOR-PARITY.md).

## GLSL source watching — 2026-10-30

Actual Pen reloaded ordinary and atomic source-file writes while preserving Size24 and a saved document tab. Invalid GLSL displayed a compiler message and red diagonal canvas stripes; restoring the file recovered the original checks. Open Pen's watcher and source reload passed65 model/I/O checks (265 assertions) and10 browser shader workflows, including retained uniforms, compiler-error retention, real changed pixels and Undo. Native parent-folder notifications remain unverified, and Open Pen's last-valid-image behavior still differs from Pen's error stripes. See [shader evidence](SHADER-PARITY.md). The pending macOS Documents permission still blocks the installed-app acceptance path; no recovery drafts were discarded.

The loaded-source picker subsequently passed11 shader browser workflows and10 source/watch model checks (59 assertions). Source reuse, default reset, Undo and retained reference ordering executed. Actual Pen's folder action revealed the GLSL file in Finder; its upload action opened a chooser that was canceled. Open Pen uses that mapping with its existing native opener capability, but its native delivery is still unverified. Visual inspection confirms264px width and24px source controls; uniform scrubbers/divider, empty suggestions and error-canvas design remain open. Final types/lint/architecture/locales/package/Vite/native build passed; the built picker has not replaced the installed ownership build.

## 2026-10-29

| Behavior/check                           | Result                                                                                                                                                                                                                                                                                                                                   | Limit                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub repository privacy and push       | Private status verified with GitHub CLI; branch `feat/open-pen` pushed.                                                                                                                                                                                                                                                                  | No packaged release.                                                                                                                                                                                                                                                                                                                   |
| Trello setup                             | Private board and four workflow lists created; fourteen workstream cards.                                                                                                                                                                                                                                                                | Workstream cards are not completion evidence.                                                                                                                                                                                                                                                                                          |
| Package build and Vite production bundle | Executed successfully.                                                                                                                                                                                                                                                                                                                   | Does not prove application behavior.                                                                                                                                                                                                                                                                                                   |
| Canvas and interchange UI                | 28 browser checks passed across the main run (27) and corrected notification-locator rerun (1): shapes, movement, deletion, undo, option-drag duplicate, export controls/files, document/image drops, supported `.pen` edit, unsupported `.pen` rejection preserving original unsaved tab. Manual recovery/duplicate/undo also observed. | Production Chromium bundle, not all tools/platforms or exact Pen equivalence. Logs: `browser-current.log`, `pen-guard-ui-stable.log`.                                                                                                                                                                                                  |
| `.pen` format                            | 214 package/Core tests passed, including supported rendering fixtures, export/re-read, gradients, embedded images, variables/themes and linked/nested instances. CLI `.pen` export/reopen produced byte-identical PNG for the controlled fixture.                                                                                        | Documented unsupported semantics still refuse import/export. Latest two loss-refusal fixes passed package checks but postdate the browser snapshot.                                                                                                                                                                                    |
| `.pen` Save/Save As                      | Actual browser file-drop → edit → Save download → Save As download; downloaded `.pen` bytes parsed and edited child preserved. Included in three-workflow production run. Autosave/storage/refusal behavior covered by targeted unit tests.                                                                                              | Native OS picker/write journey not yet executed. This initial run predates the new-document `.pen` default described below; remote storage retains `.fig`.                                                                                                                                                                             |
| Presentation                             | Two browser workflows passed: real PNG pixel/dimension check, arrows/Home/End/buttons, slide selection, empty page, Escape/close focus return, exact document/selection/viewport unchanged.                                                                                                                                              | Uses a 96vh dialog; OS fullscreen and full Pen presentation parity still open.                                                                                                                                                                                                                                                         |
| Fork identity/OAuth internals            | 68 focused tests passed; eight Rust OAuth tests passed, including a real loopback TCP callback and listener shutdown.                                                                                                                                                                                                                    | Actual OpenRouter authorization and complete co-install behavior pending.                                                                                                                                                                                                                                                              |
| Production browser MCP startup           | Ten service tests passed; production browser suite no longer emits a failed localhost probe.                                                                                                                                                                                                                                             | Native MCP/ACP execution is recorded separately below.                                                                                                                                                                                                                                                                                 |
| Codex login and generation               | `codex login status` confirmed ChatGPT login. An ephemeral read-only Codex CLI run generated a synthetic `.pen`; parsed geometry/text assertions passed and CLI rendered the expected 640 × 360 PNG, visually inspected.                                                                                                                 | This is CLI generation and render, not native ACP tool editing. No credentials copied; user explicitly approved existing Codex/Claude CLI login. Evidence: `ai-smoke/`.                                                                                                                                                                |
| Native browser implementation            | Separate-window baseline: two actual native E2E tests passed navigation/back/forward/reload, 390px viewport, WebKit PNG pixels, capture into image layer and Undo, and remote IPC denial; four Rust policy tests passed.                                                                                                                 | Embedded replacement now passed two clean native E2E tests: child belongs to main window, host bounds and ResizeObserver changes match, captured PNG606×1118 has expected pixels,20,284-byte asset placed through UI and undone with Meta+Z; remote app/OS/fs calls denied. Screenshot-level design and all overlay states still open. |
| Type checks                              | Project test type check passed after the current Save/presentation/browser additions.                                                                                                                                                                                                                                                    | Does not establish runtime correctness.                                                                                                                                                                                                                                                                                                |
| First canonical browser suite            | Three startup failures, 19 tests not run.                                                                                                                                                                                                                                                                                                | Cold development boot exceeded hooks. Fresh reload later reached editor; cold startup remains a performance acceptance gap.                                                                                                                                                                                                            |
| Broad unit suite                         | Interrupted after fixture failures and resource-contention timeouts; no overall pass. All eleven LFS fixtures restored with exact hash/size and clean-filter verification; 69 distinct focused fixture checks passed across reruns.                                                                                                      | Remaining broad failures need triage. Avoid concurrent unbounded test/build load.                                                                                                                                                                                                                                                      |

Local logs and static REA evidence are kept in ignored `local-evidence/`. Do not upload extracted proprietary artifacts. The parity matrix describes the initial source baseline; subsequent implementation needs its own executed evidence here.

## Next acceptance path

Native Save/reopen and broader ACP provider/session workflows remain open. Continue format gaps (slots/libraries/non-frame components, rich text/custom graphics), persistent script workflows, snapshot sharing, and hosted-operation equivalents. Every matrix category still needs an explicit parity verdict.

## User correction and visual-shell work, 2026-10-30

Acceptance is 1:1 **functionality and design**, not feature availability alone. See [visual acceptance ledger](VISUAL-PARITY.md). Initial OpenPencil shell failed the visual target.

- Executed: immutable browser build2 passed five workflow tests: panel switching, sidebar collapse/restore preserving the active panel, Variables dialog, vertical keyboard tools/flyout placement, Rectangle drawing, inspector without canvas movement, zoom, duplicate/undo; presentation navigation and empty state; `.pen` open/edit/Save/Save As with downloaded files reparsed. Screenshot `local-evidence/workspace-shell-build-2/workspace-dark.png` captures actual default canvas before the test helper changes its background.
- Executed: 183 focused format/save/presentation/MCP tests passed with562 assertions. Nine page-background checks passed, including imported backgrounds remaining intact. Save transactions now share a queue; race regressions cover retargeting and autosave overlap.
- Code path/newer than browser build2: Main menu moved to the Open Pen brand control, rail ellipsis now opens the actual command palette, and hidden sidebar navigation avoids duplicate tab IDs. The five-workflow browser rerun passed on build3, including command palette search focus and Escape. A further many-tab test exposed tab-strip overlap. Build4 passed eight browser workflows, including twenty open tabs, overflow controls, retained active-tab visibility, both inactive-close paths and the five core workflows. Evidence: `local-evidence/workspace-shell-build-4/playwright.log`.
- Full visual comparison and complete Pen feature coverage remain open. The single native Codex chat-to-canvas workflow below is executed; broader ACP parity remains open. No parity completion claim.

- Executed on browser build7: seven workflows passed, including first Save of a new drawing defaulting to `.pen`, actual reopen and editable-layer duplicate/Undo, existing `.pen` Save/Save As, tab keyboard focus and twenty-tab overflow, sidebar switching and drawing/zoom. The full-height canvas/dock layout preserves a persistent tab bar after a failed build6 keyboard-focus check exposed remounting. Browser dock native visuals await the next native build.
- Executed: nineteen save/source-identity tests passed with68 assertions after the first-Save default change. JSON comments passed177 package tests with499 assertions, including19 focused JSONC cases; malformed inputs remain rejected.
- Historical failure: native Codex Settings selection and composer submission reached the app, but a bounded 90-second run created zero canvas nodes. A subsequent diagnostic identified a test-port mismatch: HTTP MCP used the isolated native-test port while editor automation still connected to the compiled WebSocket port. The editor now obtains both routes from the same native-test configuration; 13 targeted routing/runtime tests passed.

## Native Codex ACP acceptance — 2026-10-30

- Executed `tests/e2e/native/codex-acp.live.spec.ts` through canonical WDIO against the isolated native-test WebView: **one test passed in 55.8 seconds**, exit 0. The test configured Codex through Settings, assigned it with the native keyboard flow, submitted one synthetic prompt through the composer, observed exactly one named 160 × 100 rectangle, and invoked document Undo to return the canvas to empty. The rendered red rectangle was also visually inspected in the saved screenshot.
- The native preflight verified the current fork's MCP executable, the locally pinned official `codex-acp` adapter, and the explicitly authorized existing Codex CLI. The run used its existing login; no credentials were read or copied. No additional permission dialog appeared. The native app and adapter processes exited after the test.
- Evidence (local, ignored): `local-evidence/native-codex-acp.log`, `local-evidence/native-codex-acp-before-undo.png`, and `local-evidence/native-codex-acp-after-undo.png`. The macOS runner reported its known `tauri-driver` discovery and teardown session warnings, while the behavioral assertions completed. Codex also relayed a skills-context-budget warning; it did not prevent this edit.
- Limit: this proves one native Codex chat → MCP canvas edit → Undo workflow. It does not establish Claude support, all model/session/permission paths, interruption recovery, provider reliability, native Save/reopen, or complete AI parity. The separate direct CLI `.pen` generation evidence above remains a different workflow.

## Proportional Scale tool acceptance — 2026-10-30

- Executed three Chromium workflows against immutable browser build 8 (`tests/e2e/tools/scale.spec.ts`): `K` plus a real handle drag doubles frame dimensions, nested text size/position and stroke weight; one document Undo restores them; Escape during a drag restores them without an Undo entry; the Move flyout selects Scale without editing the document. All three passed in 5.7 seconds. Saved flyout and scaled-content screenshots were visually inspected.
- Eight new Core cases passed for cancellation/source metadata, no-op return to the original scale, invalid factors, locked roots, preview and commit failure rollback, rotated/reflected parents, nested selection, instance occurrence scale and variable binding units. Existing rescale/binding tests passed too (16 tests, 91 assertions), and toolbar migration/customization passed 23 tests. Main TypeScript, test types, i18n and scoped lint checks passed; the already oversized canvas-input file retains a line-count warning.
- Evidence: `local-evidence/scale-browser.log` and PNG files under `local-evidence/scale-built/`. This establishes the tested desktop-browser workflows and the listed engine contracts. Native pointer delivery, every supported node/paint combination, and exact Pen modifier/multi-selection-handle equivalence remain unverified. Sections, connectors and generated shape-with-text roots remain outside the shared rescaling engine's supported types.

## Home and app identity correction — 2026-10-30

The user's screenshot exposed the inherited file-browser Home, which differs from the installed Pen Home. Direct native observation established the target: centered category/composer area, three import tiles, Recents/Drafts/Design Systems navigation, and larger file thumbnails. Browser build9 passed five Home workflows at desktop and mobile sizes, including prompt/image/category delivery to the new document, retained draft after dismiss/restore, recent-file search, library access and new-document navigation. Thirteen creation/browser regression tests passed. Final neutral borders, selection treatment and composer glow are included in the installed native build. The older native-test window is not the final packaged app.

A new original violet pen-nib icon master is tracked in `assets/brand/open-pen-app.png`. The existing desktop asset pipeline now converts it to native PNG/ICO/ICNS. Generation ran successfully;17 brand tests passed with113 assertions, including native format/dimension contracts and cache/reproducibility checks. Two browser icon checks also passed at 1× and 2× in both themes; the rendered 2× dark icon was inspected. Executed: the production-configuration debug bundle was built, ad-hoc signature verification passed, and its bundled ICNS hash matched the generated icon. It was installed at `/Applications/Open Pen.app` and launched normally. Finder Get Info displayed the custom pen-nib icon (rendered in the system's current monochrome appearance); evidence `local-evidence/native-icon-finder.png`. Dock appearance remains unverified.

## Brand popup and browser command preservation, 2026-10-30

The Open Pen brand popup now uses the observed 216 CSS-pixel width, 24-pixel rows, link group, separators, theme/UI actions and CLI link. Its destinations identify this fork and the upstream project truthfully. Browser builds append one Commands submenu using the shared File/Edit/View/Object/Text/Arrange actions; native builds retain the native menu bar instead. The browser adaptation preserves document commands without turning the brand surface back into a horizontal menubar.

Executed on immutable browser build9 at port1439: all **14 menu/brand workflows passed**. These cover keyboard submenu navigation, Escape and trigger-focus restoration, actual theme and UI visibility changes, Undo, Duplicate, zoom, Home navigation, disabled Move to page, and the ellipsis palette's Undo/New actions. The menu width and link-row height assertions passed; its screenshot was visually inspected. Evidence: `local-evidence/brand-menu-build9-rerun.log` and `local-evidence/brand-menu-build9-rerun/app-workspace-menu-brand-m-597a5-res-trigger-focus-on-Escape-openpencil/brand-menu.png`. Both presentation workflows also passed build9 in `local-evidence/brand-menu-build9.log` after their shared helper moved to its architectural home.

The first Save runs were timing-sensitive under concurrent compilation: the initial run passed imported `.pen` Save/Save As but exceeded the existing 15-second test budget while preparing a freshly saved/reopened document; the unchanged-timeout rerun passed fresh Save/Open/edit/Undo but the imported-file workflow exceeded the same budget. The retained latter trace measured initial canvas readiness at 5.08 seconds and one ten-step pointer move at 3.11 seconds, while import itself completed in about 0.8 seconds. After compilation ended, the two unchanged Save tests passed together in 26.5 seconds with the original 15-second per-test budgets and retained failure tracing enabled. Fresh Save→`.pen`→Open→editable layers→Undo and imported `.pen` Open/edit/Save/Save As with parsed download verification all executed. Evidence: `local-evidence/brand-menu-save-isolated.log`. No timeout increase or application-source change was used to obtain the pass; timing under simultaneous compilation remains a separate limitation. The native popup/theme path was subsequently executed as recorded below; these checks do not establish full Pen menu parity.

## Installed native Home acceptance — 2026-10-30

Executed normal launch of `/Applications/Open Pen.app`: Home categories/composer/import controls render, the obsolete sidebar is absent, and dismiss/restore retains an entered draft. The default titlebar caption is absent and native window controls remain accessible. Evidence `local-evidence/native-home-installed.png`. The native screenshot exposed glow painting over the composer rather than behind it. The isolated glow sibling correction was rebuilt, installed and visually verified; final evidence `local-evidence/native-home-final.png`. Window dragging and exact header offsets remain unverified.

Normal-launch Codex setup recognized the existing account, but the local canvas bridge reported outdated/unreachable and timed out. This failed path was resolved by the standalone runtime and subsequently passed normal-app acceptance as recorded below.

After compilation finished, the complete toolbar/draw/inspector/zoom/duplicate/Undo workflow passed unchanged in 7.4 seconds (`local-evidence/toolbar-isolated.log`). The earlier timeouts remain recorded as load-sensitive test evidence.

Normal native menu observation: the brand popup opened with the measured compact layout and native-only link/theme/UI groups. Its theme action changed the actual app to light and back to dark. Home → Import from browser created an empty document with the native browser pane; closing it and the clean document returned Home. Saved menu evidence: `local-evidence/native-brand-menu.png`. This is limited native delivery evidence, not all native menu behavior or full visual equivalence.

## Normal installed Codex acceptance — 2026-10-30

The normal Finder-launched application initially timed out because its Node child was blocked opening the checkout under Documents; the same command started from the development shell. The private standalone bridge removes that launch dependency without broader filesystem permissions. Its version and authenticated isolated health were executed before the final normal-app check.

Executed in `/Applications/Open Pen.app` using normal configuration (debug build, no native-test feature or isolated test ports): Settings identified the existing Codex account and connected canvas tools. Codex was saved as the Design agent. A Home prompt created a new document and exactly one `Native Acceptance` rectangle. The native inspector showed X=100, Y=100, width=160, height=100, fill=FF0000. The layer list contained that single rectangle. One Cmd+Z removed the layer and cleared the dirty indicator. The clean test document was closed; the app remains on Home with Codex configured. Evidence: `local-evidence/native-codex-installed-before-undo.png` and `local-evidence/native-codex-installed-after-undo.png`.

This establishes one normal-launch Home → Codex → editable canvas → Undo path. It does not establish all providers/models/permissions, interrupted generation, save persistence of AI edits, full feature parity, or portable distribution to another machine. Codex reported the existing skill-context budget warning; it did not prevent the edit. The first automated typed request arrived truncated after the complete rectangle specification, with later toolbar selection changes. A separate unsent native paste exceeding 200 characters retained its entire text through END OF DRAFT, and was then cleared. This points to the automated typing interaction; it does not establish arbitrary long-prompt streaming behavior.

## Canonical installed runtime confirmation — 2026-10-30

Executed the normal installed bundle again with the canonical standalone runtime (SHA-256 `44818d5c7f5ddb91695c0522b483d18a8a7ff95860e9268161c0a59d4c0f6071`). The complete Home prompt arrived through native paste. Codex created exactly one `Final Acceptance` rectangle; the native inspector showed X=100, Y=100, width=160, height=100 and FF0000. One Cmd+Z removed it and cleared the dirty indicator. Evidence: `local-evidence/native-codex-canonical-before-undo.png` and `local-evidence/native-codex-canonical-after-undo.png`. This repeats the bounded AI path on the exact final runtime; the limitations above still apply.

A relaunch exposed a separate lifecycle defect: a recovery snapshot from the earlier cleanly undone/closed test document was still offered. It was preserved rather than discarded. The recovery controller now uses the existing dirty-state predicate when flushing, removing only its own clean snapshot and protecting a new edit during cleanup.38 focused recovery/close/dirty-history tests passed with84 assertions; scoped product type-aware lint/typecheck and test lint passed. Executed after rebuilding/installing: the recovery dialog initially contained two older snapshots. Drawing a rectangle produced a third visible draft. Undo cleared dirty state; closing, quitting and relaunching left exactly the two original snapshots with unchanged timestamps/sizes. Evidence: `local-evidence/native-recovery-baseline.png`, `native-recovery-created.png`, `native-recovery-after-relaunch.png`. The Home Drafts view initially retained a stale row before relaunch. Its navigation watcher now refreshes on returning Home and ignores superseded reads. The new browser regression passed (5.6 seconds); scoped lint and full Vue checks passed. Rebuilt/installed native acceptance also passed: three drafts before Undo, exactly the two unchanged older drafts immediately after clean close. Evidence: `local-evidence/home-drafts-regression.log` and `local-evidence/native-drafts-refreshed.png`. The final app remains on Home with Codex selected. Older recovery copies were deliberately preserved.

## Continuing screen-by-screen parity, 2026-10-30

Direct live Pen observations now include Layers, Slides, Components, Libraries, slide PDF menu, library-conversion confirmation, Primitives, selected frame inspector and code-export settings. Reference images remain private in local-evidence. Slides now has previews, numbering, selection and a Present/PDF footer; PDF export uses the existing Core frame-page planner and common save flow. Components adds the guarded command and larger two-column previews. Libraries now lives inline, with local publication, library enable/disable and the existing manager.

Eight browser workflows passed in17.4 seconds, including two/one-page PDF download parsing, unchanged editor after export, presentation focus restoration, Create Component→Undo, local publication/add/remove and workspace integration. Full Vue check, scoped lint/type checks and architecture passed. Screenshot review found competing square/wide aspect classes; this is corrected with an explicit preview aspect ratio and is rebuilding for native observation. Native acceptance of this batch is pending. This is ongoing work, not full-parity acceptance.

Native panel continuation: installed the normal-config debug bundle with the explicit wide preview ratio. CUA verified a real drawn frame thumbnail, numbered card, Present/PDF footer and native export menu. The macOS Save path produced `local-evidence/native-slides-20261030.pdf`; its header, one PDF page and exact150×85 MediaBox were verified. Native Create Component converted that frame, and Libraries opened inline. Both native test edits were undone to a clean document. Shared command capability is being corrected to disable the no-op Create Component action on an already selected component; final recheck pending. Bundled Pen library cards and full inspector equivalence remain open.

Context continuation: `.pen` node Context is now stored as validated content metadata, preserved for component occurrences, editable with document Undo and exposed to get_node/get_page_tree. Malformed stored Context is rejected by the writer.200 Pen/plugin-data checks passed, including193 prior Pen cases plus the new coverage; four tool checks passed. Browser Context import/edit/Undo/Redo/save/reopen and selection switching passed; HTML export now bundles Tailwind CSS at build time, removing a browser-only Node filesystem failure. Native acceptance and final visual inspector matching remain pending. An exploratory FIG→Pen conversion failed because the reopened graph has an extra canvas and plain-node component provenance; full FIG→Pen interchange remains a recorded gap, separate from Context preservation in FIG.

## Context, inline export and compact inspector continuation — 2026-10-30

Executed: Context edit/Undo/Redo/selection switch → `.pen` download → reopen preserved the final text; full node JSON and lightweight agent page-tree reads include Context. The Pen/plugin-data checks passed200tests/574assertions; Pen→FIG save/reopen preserves Context. Full FIG→Pen back-export is still blocked by extra page/provenance diagnostics, and is not accepted. Native Save→close→Home Recents→reopen of `native-save-recents-proof.pen` retained the exact layer name and Context; saved JSON was checked independently. Successful native writes now enter Recents immediately. Private native captures and synthetic test files remain ignored in local-evidence.

Executed browser HTML export/settings: compiled Tailwind and inline CSS; exported HTML rendered at the selected layer's dimensions. Scaffold, centering and layer name/ID options affect output. External asset mode saves a ZIP retaining relative CSS/assets, with validated paths and isolated names across multiple pages. Export/DOM/save regression checks passed170tests/582assertions. The browser export no longer performs runtime node:fs reads. Native basic HTML save was executed. Absolute asset paths, default export destination and automatic internal-browser preview remain open.

Executed sidebar acceptance includes actual native Slides PDF save (valid one-page PDF,150×85pt) and native Components/Libraries presentation. Nine browser workflows passed across Context/name/component actions, HTML settings, SlidesPDF and inline library publication/add/remove. Primitives Icon and editable SVG/Figma imports subsequently passed through their real menus and Undo; the icon host stays mounted when its standalone toolbar action is hidden, and menu focus no longer closes the picker.

The default desktop inspector now uses one combined properties surface; Code and Lint remain accessible from Commands with a return action. Inherited Status, frame presets, constraints and guides remain in Advanced properties. Eighteen affected advanced/default workflows passed. Compact paired dimensions, Fill/Hug sizing and opacity/radius/clipping edits passed, with their actual graph changes and Undo checked. Clipping exposed focused native-checkbox Undo being mistaken for text editing; history routing now distinguishes toggles while retaining text-field editing. Eight keyboard history/layout cases and four Agent navigation/restoration workflows passed. The latest additional compact appearance/menu styling is awaiting its final browser/native run.

The installed normal-config debug app was rebuilt and signature-verified for Context/export settings and native Recents acceptance. The later compact inspector and Primitives changes are still source/browser evidence pending the next native build. No100% parity claim: use PARITY-STATE-MATRIX.md for remaining states.

## Compact inspector installed acceptance and full Context interchange — 2026-10-30

Executed in the installed normal-config debug app after signature verification: reopened the saved Recent proof, selected its layer and read the exact saved Context. The combined inspector exposes paired dimensions and appearance controls without the old tabs. Width150→180→native Cmd+Z restored150; Radius0→12→Undo restored0. Clip content1→0→Cmd+Z restored1 while the checkbox retained focus; Edit→Undo also restored1. Multiply was selected in the real blend menu and undone to the clean saved document. Native Code export settings with layer IDs enabled produced `native-compact-settings-proof.html`; independent output inspection found the exact node ID, layer name, compiled Tailwind and body centering. Primitives→Icon→real Lucide search→check inserted a24×24 icon and one Undo removed it, restoring the clean document. Capture: local-evidence/native-compact-inspector-proof.png. These are named executed paths, not acceptance of every inspector type/state.

The previously failing Pen→FIG→Pen interchange now executes end-to-end and retains Context on the reopened frame. Pen diagnostics accept absent FIG symbol IDs and empty internal FIG canvases; hidden canvas content/paint and real unsupported links still reject.197 Pen/Core tests passed with569 assertions. This does not establish live Figma interoperability for all content.

The remaining compact/code/property regression run passed22 cases, with the later five design-check cases passing after their UI navigation was updated for the current workspace. The off-screen marker test now locates the reachable edge pin after floating chrome displaces it. The reviewed edge-pin snapshot includes the current rail and dark page rather than the previous chrome geometry. Existing Code/marker snapshots were also reviewed individually. No blanket snapshot update.

Open native/reference gaps include top-level deferred Fill sizing (Pen writes fill_container with a numeric fallback while retaining its current geometry), Script nodes/gallery, exact Primitives order, absolute-asset/destination/browser export settings and the remaining states in PARITY-STATE-MATRIX.md. The installed build predates the latest full FIG→Pen diagnostics correction; that correction currently has automated I/O-path evidence only.

## Deferred Fill and compact flex transitions — 2026-10-30

Pen itself saved a root350×225 freeform frame with width `fill_container(350)`. Open Pen now retains that independent-axis intent as validated content metadata, preserves its numeric geometry, and emits the same Pen sizing expression. The actual imported vendor-authored audit fixture was inspected in the installed app: Fill Width checked, Fill Height clear, dimensions350×225. Native Fill Height toggle, Width clear and Undo retained geometry and restored intent. Save As→close→Home Recents→reopen retained Fill Width and dimensions; independent saved JSON confirms the expression. Capture: local-evidence/native-deferred-fill-reopened.png.

Deferred intent resolves against a layout parent's direction when reparented, while the strict Figma setter still rejects Fill outside auto layout. At this stage numeric dimension edits clear their axis's Fill intent, and one Undo restores both numeric size and intent. The later actual-app check in [Fill fallback editing](LAYOUT-PARITY.md#fill-fallback-editing-and-multi-selection-2026-11-03) corrects that compact policy: Pen retains Fill and edits its fallback. The shared sizing action records layout-induced geometry with the existing node preview transaction. Pen→FIG→Pen Context interchange also retains the root's Fill expression.

Reference comparison exposed a separate transition difference: the inherited Figma action made an empty frame Hug both axes when adding flex layout. The compact Pen inspector now preserves current dimensions and screen-axis sizing when choosing a direction, leaving legacy defaults intact. Its flex controls precede Dimensions, use the Flex Layout heading and omit the inherited Direction/Wrap controls from this compact view. Four real browser inspector workflows passed, including top-level toggle/Undo/numeric override/save/reopen and Fill↔Hug exclusivity/direction changes.354 focused engine/interchange/sizing tests passed with1125 assertions; full Vue/test types, architecture and scoped type-aware lint passed. The flex transition build is installed, with final native transition acceptance in progress.

Still open: empty Hug fallback on inspector-authored frames, full spacing/alignment states including Space Around, typed/mixed inspector menus, Script/gallery, export destination/browser behavior and the remaining state matrix. Full parity remains unaccepted.

## Empty Hug fallback, history identity and actual Pen interoperability — 2026-10-30

Native comparison reproduced empty Hug350→0 in Open Pen versus350→350 in Pen. Empty Hug now keeps validated per-axis fallback metadata rather than imposing permanent minimum dimensions: content controls the Hug size when present and deleting that content restores the fallback. The Pen reader no longer turns fallback expressions into authored min-width/min-height constraints. Invalid fallback metadata rejects on export.381 focused engine/interchange/history tests passed with1216 assertions.

A separate native finding showed the document remaining dirty after Undo despite byte-identical `.pen` output. A focused task-settling test reproduced it. Node preview commit now publishes the content delta before recording its history entry, so the document revision belongs to that entry. The reproducer, existing preview/history/layout tests and browser saved-state workflow pass. This retains outside-history/collaboration dirty-state protection.

Executed in the installed normal-config app: opened the saved350×225 fixture, chose Vertical, selected Hug Width, observed width350 and Fill Width off; two native Undos restored Freeform, Fill Width and the clean saved tab. Capture: local-evidence/native-empty-hug-matched.png. Then Save As produced native-hug-interchange-proof.pen. The actual `/Applications/Pen.app` opened that file and its inspector showed Vertical, Hug Width on, Fill Width off, width350 and height225. Capture: local-evidence/pen-openpen-hug-interchange.png. The original user design was not edited. This verifies this specific cross-app path, not all supported node/paint/script types.

Eight browser inspector workflows passed in22.5seconds, including Fill save/reopen, empty Hug fallback, geometry-restoring Undo, clean-state restoration, Context save/reopen and HTML export/settings. Vue/test types, architecture and scoped type-aware lint passed; the native build was signature-verified. Remaining states include exact gap/padding controls and serialization state, alignment enablement, typed/mixed inspectors, Script/gallery and other matrix rows.

## Live distribution, padding data and alignment — 2026-10-30

Space Around now uses the layout engine's live distribution rather than imported static gap/padding approximations. Its validated content metadata preserves authored `.pen` distribution, and HTML export projects `justify-content: space-around`. Numeric gap remains disabled during automatic distribution. The compact inspector highlights the distributed alignment row or column and uses the observed radio size/borders, paired padding order, four-sided padding arrangement and Absolute Position checkbox. Root alignment and flex-flow child alignment are disabled; an absolute child can align within its parent.

Fixed a separate parser data-loss bug: a four-value padding array previously matched and was truncated by the two-value tuple validator. Strict tuple lengths now preserve all four sides and reject malformed lengths. The writer emits canonical scalar/pair/four-side forms after variable substitution, preserving side bindings.

Executed browser path: choose Space Around → resize300 to600 → child positions35/135/235 to85/285/485 → Undo restores geometry and a second Undo restores the clean document → choose Space Between then Around → Save/reopen → render exported HTML and measure the same positions. Flow child alignment is disabled; Absolute Position enables it; Align right and two Undos restore participation and all sibling geometry. The final inspector/auto-layout browser suite passed28 cases in48seconds, including real nested-instance reordering and padding/gap canvas editors. The reorder test now grabs the text's center instead of a resize handle. The two advanced-layout screenshots were reviewed individually for the current panel width and shared controls before updating them.

Executed installed native path: imported the actual Pen reference, resized300 to600 and observed child X85; enabled Absolute Position, aligned right to X570, then three native Undos restored X35, flow participation, disabled alignment and the clean saved tab. Entered padding top5/right10/bottom15/left20; Save As→close→Recents→reopen retained all four sides and Space Around. Independent saved JSON contains `[5,10,15,20]`. Actual `/Applications/Pen.app` opened that saved file with all four sides,300×100 geometry and Space Around intact. Private captures: `native-spacing-padding-reopened.png` and `pen-openpen-spacing-padding-interchange.png`. The latest signature-verified normal debug build also contains the final radio borders, single-line labels and compact padding order.

Checks:274 Pen/interchange/DOM tests with807 assertions;68 layout/preview/reorder tests with257 assertions; application/Vue and test types, architecture and scoped lint passed. Existing Core layout file-length warning remains. These checks establish the named paths only. Still open: independent-padding mode persistence/collapse/Undo, imported `.pen` canvas theme (currently light against Pen's dark reference), other typed/mixed inspector menus and the remaining state matrix. Actual Pen collapse normalizes bottom to top and left to right, and expanding/collapsing participates in Undo; the inherited local-only toggle does not yet reproduce that behavior.

## Official feature documentation and padding/theme continuation — 2026-10-30

The official documentation inventory is now committed at `1dc40a77d`: 24 pages, 240 indexed headings, 152 unique requirements, 89 shortcut bindings, CLI/MCP contracts and serialized field families. The source-page/requirement coverage, unique IDs, status vocabulary and local Markdown links were checked. This establishes documentation inventory coverage, not full discovery of undocumented native states or product acceptance. Every requirement remains open or partial. See `docs/pen-feature-reference/README.md`.

Independent padding mode now participates in document history. Collapsing four sides normalizes bottom from top and left from right, copies the matching variable references and unit scales, and removes stale opposite-side bindings/scales. Expansion can display four symmetric fields without changing values. Authored four-value arrays initialize independent mode; canonical .pen serialization still compacts equal sides, matching the isolated settled Save observed in actual Pen. Imported pages without authored backgrounds now take the current interface theme; explicitly authored backgrounds remain unchanged.

Executed automated checks: 39 focused tests/160 assertions for padding modes, scaled bindings, imported backgrounds and Pen writer behavior; eight browser inspector/spacing/padding/theme workflows, followed by two focused browser spacing/padding workflows after unit-scale changes. Source/Vue types, test types, scoped lint and architecture passed. Core's existing oversized figma-api entry still emits a max-lines warning (606 lines). Package and Vite builds and the normal-config native package completed; the installed app signature was verified.

Executed native on the preceding equivalent binding build: opened an independent four-variable padding fixture, collapsed to 5/10, saved, and independently read .pen padding as ['$top', '$right']; native Undo and Save restored all four values and references ['$top', '$right', '$bottom', '$left']. Earlier native mode/Undo and dark imported canvas evidence remains. The final installed build was then reopened through Recents: four bound values 20/10/5/15 were visible; collapse showed paired 5/10 and a dirty tab; native Cmd+Z restored all four fields, independent mode and the clean saved tab. Capture: local-evidence/native-bound-padding-final-undo.png; the rendered canvas remained dark. Native scaled-unit serialization and exhaustive inspector/menu visual matching are not established by those checks. Recovery snapshots were retained.

Actual Pen color and gradient popups were inspected on a synthetic reference and the color popup capture was retained privately. Their full layouts and remaining paint/effect/type states still require independent matching; the inherited selection-colors section is also an observed compact-inspector difference. Full parity remains open.

## Paint popup behavior from actual Pen — 2026-10-30

Actual Pen inspection established a 264px paint popup, a separate stop-color popup, one-stop gradients, and Escape retaining a solid edit (D9D9D9→11D9D9). The default single-frame inspector has no inherited Selection colors section. The compact inspector now omits that section while Advanced and mixed-selection editing retain it; the paint popup is 264px with stretched category controls and a full-width gradient chooser. Nested stop-color editing reuses the existing picker. The minimum is one stop; removal computes the selected index before publishing the reactive array, and single-stop ramp/swatch CSS uses a solid color.

Inherited outer-Escape cancellation was a real mismatch with Pen, not a parity requirement. The paint popup now closes and commits on Escape; Undo restores the prior binding and color. Five focused fill/stroke browser workflows passed; a later rendered-pixel check verified one-stop Linear, Radial and Angular at [17,0,255,255]. The one-stop unit check passed with seven assertions. Mixed-selection color editing passed using a managed development server; its first preview-server attempt could not load a development-only fixture module and was not a product failure. Source/Vue/test types, scoped lint, architecture and test placement passed.

Executed in the installed normal-config signature-verified app: selected an independent frame, opened Gradient then its stop-color popup, edited RGB to 17/0/255, dismissed the nested popup, removed the other stop, closed the outer popup with Escape and saved. Independent JSON inspection found one #1100FF stop. Close→Recents→reopen retained the stop and its rendered preview. Actual /Applications/Pen.app opened that same saved file and rendered the expected 300×100 gradient frame. Captures: local-evidence/native-gradient-one-stop-reopened.png and local-evidence/pen-openpen-one-stop-interchange.png. Recovery snapshots and prior installed app backup were retained.

Open states are in docs/PAINT-PARITY.md: Mesh is absent, Diamond is inherited, initial conversion defaults differ, and exact format/channel/eyedropper/blend menus, history granularity, all paint types and failure states still need matching. This named native/browser/interchange path does not establish full inspector or product parity.

## Paint category defaults and gradient direction — 2026-10-30

Live Pen conversion of gray, red and translucent red reset to opaque black/white. Gradient→Color reset to opaque D9D9D9. The saved gray reference confirms bottom-to-top direction (rotation 0, size.height 1). Later reference Save calls left red/alpha at their earlier source values, and a fresh Save As proof was absent; those reference serialization results remain unverified rather than inferred from visible controls. The original user design was untouched.

Open Pen now starts category conversions with fresh paint values and no stale gradient data, using existing color/geometry helpers. The Figma gradient conversion helper remains unchanged. Nine focused gradient/conversion unit checks passed with 35 assertions. Eight browser workflows passed, including all three input cases, top/bottom scene pixels, return to gray, Undo, variable fill and stroke paths. Source/Vue/test types, scoped lint, architecture and test placement passed; package/Vite/native builds completed and the installed signature verified.

Executed native: loaded #FF000080 and read 50% opacity, converted to Gradient with opaque black/white stops, closed with Escape and saved. Independent JSON inspection found gradient rotation 0, opacity 1 and both expected stops. Saved proof: local-evidence/native-paint-conversion-gradient-proof.pen; capture: local-evidence/native-conversion-gradient-default.png. Converted back to Color and saved opaque D9D9D9. Cmd+Z restored Gradient and dirty state; Cmd+Shift+Z restored gray and a clean saved tab. This verifies the named conversion path, not exact history granularity or all image/shader/blend/category states.

## Compact color formats and keyboard ownership — 2026-10-30

Actual Pen's live menu establishes RGBA/HEX/CSS/HSL, alpha 0–1, six-digit HEX retaining alpha, full stored alpha in CSS, and global format preference. Open Pen independently implements those compact controls through the existing color model and parser. Advanced retains HSB/OkHCL. Native review corrected selector width, color-thumb clipping/translation and an inherited RGB-to-HSV area mismatch.

Native dropdown navigation exposed a one-pixel layer nudge. Nudge keys now share the existing overlay ownership guard and respect consumed events; browser verification checks color-menu/thumb arrows preserve geometry while canvas arrows still move and undo. Single-layer rename reveals Layers from Agent. The page-shortcut fixture explicitly focuses the canvas, avoiding a Home-tab focus carried from a preceding test.

Executed: 70 selected browser workflows passed in 1.4 minutes, including compact/Advanced formats, invalid input, stroke Undo/bindings, one-stop gradients/defaults, history and keyboard navigation/tools/rename. RGBA formatting round-trips 4 alpha cases with 8 assertions. Source/Vue/test types, scoped lint, architecture and test placement passed; package/Vite/native builds completed and installed signature verified.

Executed installed native: RGBA read of #D9D9D980, CSS edit to rgba(18,52,86,0.5), HSL hue edit, HEX edit to green preserving alpha, Escape→Save wrote #00FF0080. Close→Recents→reopen retained green/50% and HEX preference. Final build reopened the separate keyboard proof, read full CSS alpha and HSV saturation, edited CSS to #123456 at 0.5, then keyboard-nudged the color thumb from saturation 79→80. Save wrote #11345780 with X0/Y0 unchanged. Native Undo restored 1D3A57 and dirty state; Redo restored 113457 and clean saved state. Private captures: native-color-formats-hex.png and native-color-formats-final.png. Recovery snapshots and preceding installed build were retained.

Full paint/product parity remains open. Eyedropper, blend menu placement/modes, Mesh, exact paint history granularity, remaining type/effect/paint states and the full state matrix are not accepted by these checks.

## Paint blend popup, stroke rendering and interoperability — 2026-10-30

Actual Pen's popup droplet opens 18 grouped blend modes. Open Pen now places the existing 16 supported modes inside compact fill/stroke popups using the shared select/groups. Advanced retains its appearance/fill/effect controls. Blend changes preserve color-variable bindings and stroke geometry and commit separately from channel changes. Linear Burn/Dodge remain unsupported; full menu parity is open.

The common renderer stroke path now applies the paint blend mode to stroke/outline-fill paints and resets both after every stroke. Seven renderer paint checks passed (15 assertions). A reviewed committed canvas baseline and exact browser pixel checks cover Multiply over red and a following normal green stroke, including smoothed corners. Twelve focused browser workflows passed: bound fill/stroke settings/Undo, Advanced style detachment and multi-selection, color formats, gradients/defaults and rendered strokes. The Advanced effect snapshot was separately reviewed for current inspector width with the cursor outside its fields; no blanket update. Source/Vue/test types, scoped lint, architecture and test placement passed. Package/Vite/native builds completed; installed signature verified.

Executed installed native: changed a fill bound to '$ink' to Multiply, saved, then changed the stroke to Screen and saved. Independent JSON retains '$ink', multiply/screen, strokeWidth 12 and X0/Y0. Undo/Redo restored dirty/clean state. Close→Recents→reopen retained ink and 12px; reopening the stroke blend menu selected Screen. Actual Pen.app opened the same file, displayed the variable and Inside/12 stroke and rendered its dark red interior/blue border. Private captures: native-paint-blend-saved.png, native-paint-blend-reopened-menu.png, pen-openpen-paint-blend-interchange.png. All-mode rendering and exact visual matching remain unverified.

The previously absent actual Pen Save As reference is now present; its JSON confirms the red gradient's opaque black/white stops and rotation 0. Alpha is saved in its final D9D9D980 solid state. A later Pen Multiply Save confirms blendMode 'multiply'. This closes red serialization evidence, not alpha-gradient serialization. Next: actual Pen's paired stroke Position/Weight and Join/Cap rows, Linear Burn/Dodge, eyedropper/Mesh and remaining matrix.

## Compact stroke controls and independent widths — 2026-10-30

Actual Pen's Position/Weight and Join/Cap rows, menu options, left/top/right/bottom order, Mixed weight, non-destructive collapse and common-weight behavior were observed on the synthetic reference. A new independent file opens collapsed. Open Pen now uses these compact controls; Advanced retains its extra settings. Width editing preserves paint bindings/alignment, detaches overwritten numeric references and restores prior side bindings/scales through Undo.

Executed: two SDK checks/14 assertions, fifteen stroke browser workflows, and two focused browser workflows after final presentation corrections. Source/Vue types and scoped lint passed. Two Advanced panel snapshots were reviewed individually; its alignment width was reduced to preserve the adjacent weight. Existing locale-message max-lines warning remains.

Executed installed native: Save As→relaunch→Recents retained sides 5/12/12/12, Round/Square and '$ink' with multiply/screen. Collapse retained Mixed; common Weight 20 set all sides; native Undo restored the unequal widths and clean saved tab. Actual Pen opened that saved file with Mixed and all four expected values after expansion. Inside fits in the installed paired row and Mixed has accessible value text. Final collapsed-on-open correction is browser-verified and awaits the next installed build. Captures and fixture are private in local-evidence. Exact glyphs, paint-row clipping, mixed/type states and full inspector parity remain open.

## Compact paint rows, effect popups and saved effect blending — 2026-10-30

Actual Pen comparison established the four shadow/blur choices plus Shader, the paired popup fields/defaults, duplicate-blur disabling and reverse display of the serialized effect array. Open Pen now presents the four supported choices as popups and preserves model/file order. Advanced retains inline extra settings. Shared select close-focus forwarding fixes the add-menu handoff. Compact bound paint rows show the variable name without opacity; unbound rows preserve full hex/opacity width and keyboard variable access. The collapsed-on-open stroke default is now installed and observed.

Executed:38 paint/stroke/binding/Advanced browser workflows; five final compact/Advanced effect workflows after order correction;67 Pen export/effect/save checks with244 assertions. Five new writer checks have17 assertions. Strict named popup/inline snapshots were reviewed individually. Source/Vue/test types, scoped lint, architecture, test placement and locale checks passed. Spanish Color is an intentional identical translation. Existing locale-message file-length warning remains.

Native .pen Save As discovered a genuine effect-blend export restriction. Edits were preserved to FIG before installing the writer fix. Actual Pen's own saved reference confirms multiply serialization; the writer now reuses supported blend spelling and still refuses unsupported pass-through. Installed retry saved #33669940, Multiply, X0/Y4 and Blur16 while preserving X0/Y0,300×100 geometry, stroke sides and paint bindings. Close→Recents→reopen retained settings. Actual Pen opened that saved file and displayed the same color/alpha/blend/offset/blur values. Private evidence: native-effects-popup-recovery.fig, native-effects-popup-acceptance.pen, native-effects-popup-reopened.png and pen-openpen-effects-popup-interchange.png. Full Shader effects, exact effect icons, multi-selection and all-mode rendered comparisons remain open.

## Linear blend menus, rendering and file interoperability — 2026-10-30

The18-mode compact menus now include Linear Burn/Dodge. Actual Pen exports established Multiply/Plus semantics, including additive alpha. Shared mapping and existing rendering paths implement these semantics; no custom shader/cache was added. All paint/effect format and API boundaries were extended.

Executed:268 targeted tests/847 assertions; four browser workflows including fill/stroke/shadow menu changes, geometry-safe Undo and SVG layer alpha output; six reviewed canvas baselines passed a separate non-update run. Source/Vue/test types, scoped lint, architecture/test placement/i18n and package/Vite/native builds passed; installed signature verified. Independent review found no defensible new defect and confirmed remaining layer .pen/SVG paint-effect limits.

Installed native Save As→close→Recents→reopen retained a menu-driven Linear Burn→Linear Dodge fill change at X0/Y0,64×64. Actual Pen opened that saved file and read both modes on fills/strokes/shadows. Native File→Export Selection→PNG matched opaque reference samples exactly. Comparing its240×300 frame with actual Pen's export found a one-red-channel-step difference on the4096 half-alpha patch pixels; the other67,904 pixels and all other channels match. This quantization mismatch is open, not exact pixel parity. Native hover review also exposed an opacity/variable-button overlap, now the next correction. Detailed evidence/limits: PAINT-PARITY.md. Full design/functionality parity remains open.

## Paint hover correction and category accessibility — 2026-10-30

Actual native review found the hover variable button covered the opacity's final digit. The shared compact paint theme now keeps that trigger before opacity, while unresolved bindings reserve their recovery action. Compact category controls use Pen's Color/Gradient labels and expose selected states for all four categories. Advanced names stay unchanged.

Executed:14 existing color/gradient/stroke/unresolved-binding browser workflows; a temporary visual inspection verified the trigger does not overlap opacity and opens its picker, then was removed. The affected unresolved dark baseline was reviewed individually and passed a separate non-update run in light/dark. Source/Vue types, scoped lint, architecture and locale checks passed. Spanish Color and Polish Gradient are intentional identical translations; existing locale-file length warning remains. Vite/native builds and installed signature verified.

Installed native: focused #CC9933 and100% are visible together; Apply variable opens the native WebView picker, Escape returns to the row, and the popup exposes Color selected/Gradient unselected. Switching to Gradient flips those accessible states and displays the gradient editor. Escape→Undo restores #CC9933,X0/Y0 and a clean saved tab. Private capture: native-paint-hover-corrected.png. New actual-Pen Mesh/Shader/Goodies observations are in pen-feature-reference/paint-controls.md; they remain implementation/acceptance gaps.

## Screen sampler integration — native result pending,2026-10-30

Six controlled-platform browser workflows execute sample/render/Undo, cancellation, failure, invalid output, stale-result protection and unavailable-API behavior. Rust/source/Vue/test types, architecture/locales/scoped lint and native build/signature checks passed. Two review findings were corrected: macOS-only native availability and main-editor command restriction. The final build is installed.

The real OS pick is NOT accepted: native automation enters pending but has not delivered a color or cancellation result. Repeated input attempts stopped after three paths. A manual pick was requested; work continues independently on Mesh. No original fixture overwrite occurred. Exact scope and re-entry: [EYEDROPPER-PARITY.md](EYEDROPPER-PARITY.md).

## Independent Mesh paint implementation — 2026-10-30

Actual Pen provided the popup/grid/selected-point/outline/semantic-swatch behavior and model probes. Open Pen now has Mesh fill/stroke model/rendering, grid/color inspector, point/tangent previews, mirroring/outline state, Undo/cancel and supported editable format persistence. Eleven browser workflows passed with a reviewed strict Mesh canvas snapshot. The broader relevant run passed448 tests with1550 assertions;24 heavy fixture cases were skipped. Source, Vue and test types, full lint, architecture, locales, test placement and package quality passed. Package/Vite/native builds and the installed signature were verified.

Review found and corrected ordinary-node FIG alias loss, stale Mesh→Solid aliases, Figma alias reporting/replacement, and instance metadata loss. FIG reopen/sync tests cover changed vertex aliases, colors/handles/positions, clearing a Mesh paint and continuing to inherit unrelated component bindings. The rejected broad binding-ownership approach was replaced by ownership of individual Mesh vertex paths. No speculative change to the shared ColorPicker Escape handler remains. Some intermediate browser failures were invalidated by Vite reloads during source edits; the final browser run used unchanged source and waited for format-menu dismissal before typing.

This is partial evidence, not parity acceptance: [MESH-PARITY.md](MESH-PARITY.md) tracks exact render differences, external-grid limits, SVG refusal, multiple-point behavior and native Save/reopen/interchange. Installed Open Pen now executed fill grid/Undo, point drag and literal color editing, Save As → close → Recents → reopen. Actual Pen read the saved geometry, Mesh values, edited color and surviving vertex alias. Native stroke grid resizing/Undo also restored the clean saved state. The grid chooser/selected-control presentation was subsequently corrected from actual Pen measurements; installed inspection confirmed Point/Handles,24px actions and compact chooser dimensions; the chooser placement was subsequently corrected to above the trigger. A later scaled-instance FIG regression exposed and corrected8→16px stroke geometry loss; six focused FIG tests passed after paint-only metadata projection. A late #9933CC sampler result was preserved by Save As and read by actual Pen, but the OS picking action was not observed and remains unaccepted.

## Multiple Mesh vertices and nested picker focus — 2026-10-30

Actual Pen probes establish Shift multi-selection, Mixed/Selected Points, black mixed-picker seed, subset shuffle, plain-drag collapse and independent position/curve resets. Open Pen implements these shared fill/stroke paths and preserves untouched aliases/fallback colors. A disconnected format-menu scope delayed until a timer caused HEX→Tab to escape both pickers; a registered Reka2.10.5 patch removes only the scope synchronously while retaining deferred focus restoration. The deterministic delayed-timer test fails on the original dependency and passes with the patch.

Executed:16 targeted unit tests/64 assertions,24 repeated Mesh/browser/snapshot checks, then48 consolidated browser workflows across Mesh, nested color focus, formats/history, ordinary gradients, effects, settings and variables. Source/Vue/test types, full lint, architecture, locales, test placement and changelog checks passed. Package/Vite/native builds and installed signature verified. Installed native Shift-selected two vertices, changed both to #336699 via HEX→Tab, saved to native-mesh-multi-proof.pen, closed and reopened from Recents. Native popup retained #336699; actual Pen read both literals, unchanged moved center, $Ink alias,80% opacity and separate16px Inside Mesh stroke. This does not close all native reset/shuffle, pixel/glyph, external-grid or SVG acceptance.

The user supplied real screen-pick feedback: purple #9933CC becomes pink on the square. The saved square/background both read #9933CC and the square has Linear Dodge; actual Pen reproduces that pink rendering. Native OS cancellation and independent automated observation of the sampler remain open. Full product parity remains open.

## Native paint glyphs and Mesh export reference — 2026-10-30

Compact paint category and Mesh tangent glyphs are independently drawn using the existing mask-icon helper. Mesh action weights, separate label/action rows and Mixed swatch alignment follow the observed Pen controls. Twelve Mesh/nested-focus browser paths, Vue types, scoped lint and architecture passed; Vite/native builds and installed signature verified. Final native visual inspection/capture confirms delivery. Native two-color shuffle changed the first vertex to #AA4488 and Undo restored the clean saved state. This does not establish exact whole-app visual parity.

Pen’s native Mesh export menu offers PNG/JPEG/WEBP/PDF; PDF disables scale and describes selected-layer page ordering. Its executed single-layer export produced a256×256pt PDF with a512×512 image. Open Pen currently requires adding export-setting rows, unlike Pen’s immediate controls; its PDF goes through SVG and therefore refuses Mesh. Correcting those two concrete gaps is next.

## Direct image/PDF export and native codecs — 2026-10-30

Actual Pen inspection establishes direct PNG/JPEG/WEBP/PDF controls,1×/2×/3× image scale, disabled/reset1× PDF scale, Export layers (N), exact PDF help and stroke-then-fill page order. The compact inspector now follows those controls; Advanced retains extra export rows. Choosing an export does not change the document. Mesh pages use2× raster PDF while ordinary vector/text pages remain vector; hidden nodes and disabled Mesh paints do not trigger rasterization. Independent review found that visibility defect and it was corrected with regressions.

Native execution caught two failures browser success did not establish: WEBP had no encoder in WKWebView, and JPEG composited transparent artwork over black. The guarded editor-only native lossless WEBP fallback reuses the image crate, validates bounded input/dimensions/allocation and runs off the UI thread. JPEG now uses a white matte; PNG retains alpha. Independent follow-up review found no further defensible defect and identified lossless-quality and large-IPC limits.

Executed:33 PDF/raster tests/92 assertions;3 Rust codec tests;22 export/presentation browser regressions, then2 compact paths repeated after count/scale corrections. Source/Vue/test types, full lint (existing warnings), architecture, locales, test placement, package/Vite/native builds and installed signature verified. The two CJK locale review entries preserve the technical term PDF.

Installed native Save produced valid512×512 PNG/JPEG/WEBP files. WEBP is pixel-identical to the final PNG including alpha. The same selection as actual Pen produced a two-page PDF, stroke first and fill second; pages were rendered/opened and visually checked. PDF1× disabled, Export layers (2), return-to-PNG1×, final help text and24px action were observed; the source tab stayed clean. Native WEBP versus Pen differs by up to3/4/3 RGB bytes with identical alpha; JPEG versus Pen reaches4/4/5. These rendering differences and remaining failure/keyboard/large-image states stay open. Detailed files/limits: EXPORT-PARITY.md. Continue to the remaining Mesh/Shader/inspector/menu gaps; full product parity is not complete.

## GLSL source controls and export boundaries — 2026-10-30

Actual Pen native measurements establish annotated source controls, logical bottom-left fragment coordinates, premultiplied alpha samples, editor time animation and time-zero PNG output. The independent implementation adds bounded local/HTTP GLSL loading, annotated numeric/vector/color controls, shared fill/stroke edits, WebGL still/live rendering and source snapshots in supported editable formats. Unsupported texture/SDF/mouse bindings and component-code exports report a refusal.

Executed:256 focused model/I/O/annotation/loader/FIG tests with736 assertions;101 SVG/off-page/PDF tests with245 assertions;22 Mesh/shader/export/stroke browser workflows, including strict canvas pixels, stale-load selection cancellation and an actual time-zero PNG download. Source/Vue/test types, full lint (existing warnings), architecture, locales, test placement and changelog checks passed. Package/Vite/native app bundles built. Review found and corrected off-page preparation, SVG image-pattern strokes, PDF pattern loss and missing non-solid fill opacity.

An initial native candidate was installed and its signature verified. Opening the synthetic fixture is blocked on macOS's pending Documents-folder permission after the ad-hoc signature changed. Process/TCC evidence identifies that wait; automation is prohibited from the permission-prompt app, and user approval was requested. Later review corrections are in the latest built bundle but have not been installed or natively accepted. Recovery drafts remain preserved. Native source edit/save/reopen/export acceptance remains open.

A separate executed diagnostic confirms that editing a cloned shader can overwrite the original's shared frame. Review also confirms FIG content-hash canonicalization can merge distinct shader identities with identical pixels. Those defects are the next active implementation unit; the passing single-paint paths above do not establish multi-paint or duplication parity. Texture/effect/gallery/watching, exact Mesh rendering and remaining screens/menus stay open. See SHADER-PARITY.md and PARITY-STATE-MATRIX.md.

## Independent shader frames, component metadata and image resources — 2026-10-30

The clone-edit diagnostic reproduced original-frame corruption. Shader edits and asynchronous frame commits now detach shared/content-addressed image resources, including ordinary image, stroke, vector-region and styled-text consumers. A deferred renderer regression introduces a consumer while drawing is pending. Matching shader metadata now follows component paint updates while explicit paint overrides survive. Equal-preset reapplication avoids an invisible Undo step.

New FIG slot metadata keeps distinct presets with identical time-zero pixels independently addressable while native FIG image assets remain content-addressed and deduplicated. Executed cases cover multiple fill/stroke slots, a second save, clipboard blobs, instance overrides, lazy page loading after live edits, and two document versions with the same GUIDs. Selection extraction and native clipboard collection now retain all supported image-paint references; decoded2× PNG tests establish actual color/alpha for shader-only strokes, correcting a blank raster that a PDF-image-existence assertion missed.

Replacing a focused numeric shader control could prevent its queued focus-clear event from reaching the editor, blocking document Undo. The synchronous event now reaches the editor before replacement. Six repeated duplication paths and30 combined shader/Mesh/export/number-field/focus/stroke browser workflows passed, including real scene pixels before/after uniform edit and Undo. Shader fixtures explicitly reset viewport state because the preceding stroke fixture intentionally uses200% zoom.

Executed:664 model/I/O tests,3217 assertions,24 existing gated skips; source/Vue/test types; full lint with existing warnings; architecture, test placement and changelog; package/Vite/native bundle builds and bundle signature. Independent review found no remaining defensible defect in this unit. Whole-archive reader digests, including diagnostics, match d4b9928c4 for gold-preview.fig (2357 nodes,320 variables,3 images) and material3.fig (78426 nodes,336 variables,89 images). This is structural preservation evidence, not full rendered/archive/native Figma equivalence.

Native installed-app acceptance still requires resolving the macOS Documents-folder permission prompt. Recovery drafts remain preserved. Full Pen.app design/functionality parity, source watching, texture/effect/gallery behavior and remaining screens/menus remain open; continue from PARITY-STATE-MATRIX.md.

## Shader diagnostics, stale validation and resource history — 2026-10-31

Actual Pen's invalid GLSL export establishes a transparent red diagonal hatch and one-logical-pixel border. A missing-source action commits the failed URI, clears overrides, marks the document edited and hides controls; Undo restores the old source and Size24. The synthetic reference's original GLSL was restored byte-for-byte, blue checks observed and its tab saved clean.

The independent diagnostic renderer now supplies error frames to the canvas/export path and preserves a last-valid source snapshot for recovery. Measured native2× rectangle comparison has410 alpha-byte differences out of307200, maximum one, with sampled border/red/transparent pixels equal. This is close measured output, not full pixel parity across shapes/transforms/scales. Different-URL errors are Undoable edits; same-URL reloads remain derived resource state and do not consume an Undo step.

A common applicability guard covers successful and rejected validation against the whole active-paint snapshot. Tests execute a delayed scalar failure after correction to a vector, a consumer added during validation, orphaned metadata after solid replacement, diagnostic persistence and recovery. Pending picker reads also check paint, graph and document identity.30 focused model tests/127 assertions and12 shader browser workflows passed, including a real diagnostic PNG download, Undo and retry; source/Vue/test types passed. Full lint (existing warnings), architecture, test placement, changelog, Vite/native debug build and installed signature passed. Independent source review found no further concrete defect. The installed app now accepts clicks, and its recovery notice was closed without deleting drafts; the diagnostic candidate is now installed with a retained prior-build backup. Opening the fixture stalls in the synchronous native filesystem open command, captured in shader-diagnostics-native-stall.sample.txt. Current TCC logs do not independently prove the reason for this wait. Native source/edit/save/reopen/export acceptance remains open.

## Empty shader source and placeholder export — 2026-10-31

Actual Pen's cleared source hides controls and renders a checkerboard. A fresh synthetic document establishes six suggestions and Gallery; the prior loaded-source reference was restored and saved clean. Native2× PNG export includes the eight-logical-pixel white/black checker at alpha26 and a one-logical-pixel opaque #808080 border. The independent640×480 placeholder renderer matches every RGBA byte of that reference PNG. Other geometry, scales and transforms remain unqualified.

Open Pen now clears its source and overrides as one Undoable edit, cancels pending reads, renders the placeholder and preserves its hard checker boundaries in PNG export. An unavailable nonempty URI renders a diagnostic instead of being classified as an empty source. Core/CLI visual exports refuse missing/stale placeholder frames.76 related model/I/O tests/285 assertions,14 shader browser workflows and the final two affected workflows passed. Canvas baselines were rerun without update mode, and a real downloaded PNG checks measured border/checker samples. Source/Vue/test types, full lint (existing warnings), architecture, test placement/changelog and package builds passed. The first export test caught interpolation at a checker boundary; the corrected image-shader sampling passed. The installed app remains the prior diagnostic build; its file-open wait is unresolved, and no complete native parity claim follows from these results.

## File guides and resolved MCP status — 2026-10-31

Actual Pen's code-export dialog, informational Figma toast and CLI-documentation action were re-observed. Independent Open Pen routes now use the existing shell/browser catalog, with a measured large dialog, live local-server state, existing MCP Settings navigation, a neutral Figma toast and this fork's CLI setup link. A physical bundled native test delivered all three File actions from Home. Native observation caught a stale displayed port0 endpoint, corrected in the shared runtime health update. Source review also caught and closed the duplicate-F8 viewport conflict; the guide's F9→toast→Close keyboard journey is executed in the browser.

Four final guide browser workflows,20 menu/toast/import model tests,11 runtime model tests, eight shared dialog/toast Storybook regressions, the final native guide/endpoint workflow and physical File/Home sequence passed. Adjacent browser sampler/snapshot and native snapshot/chat-text-size paths retain their named passing results. Normal bundle/signature and test-driver exclusion passed. These results establish the described navigation/status paths, not external-client configuration, code generation, full CLI contracts or exact guide/toast pixel parity. See GUIDES-PARITY.md for failed probes, logs and open acceptance. The installed main profile and its recovery data remain unchanged. Native eyedropper pick/cancel automation remains unresolved even in a minimal AppKit diagnostic; no speculative implementation change was made.

## Native Window menu and document shortcuts — 2026-10-31

Actual Pen Window actions and document navigation were re-observed without document edits. Open Pen’s macOS menu now follows the nine observed labels/order; predefined OS actions handle Minimize, Zoom and Bring All to Front, and Window uses the existing main-window reveal path. Document-only previous/next wraps past Home, movement respects Home and sequence boundaries, and Cmd/Ctrl+1…8/9 selects a numbered/last document without stealing Shift+1/2 zoom. Browser command metadata remains unchanged.

Executed:26 model checks/73 assertions; final native numbered/input/Home/zoom journey; physical menu navigation/reorder/theme/Zoom/Minimize; final Minimize→Window restoration with preserved document state; physical previous/next/move keyboard shortcuts. The first layout exposed and rejected extra macOS tiling items; the final nine-item accessibility inventory has no such extras. Source/Vue/test/native type checks and architecture passed; independent source review found no concrete defect. Private logs and remaining limits are in MENU-PARITY.md. Bring All to Front was only activated while already front; multiple windows, all OS states, exact typography and Help remain open. The installed main app and recovery data remain unchanged.

## Help destinations and native literal labels — 2026-10-31

The six Help positions now reach independent Open Pen documentation, prompt examples, editor setup and support through the shared browser/native catalog. Five browser workflows and three combined native guide/Help/shortcut tests passed. Physical six-item native delivery from Home, one recorded URL per action and restored document selection/dirty state passed in58.8s. Native inspection caught and corrected literal ampersand stripping at the shared menu boundary. Source review found no concrete defect.

The native search field still differs from actual Pen: explicit Help registration adds the OS feedback item, but search remains absent. A minimal AppKit diagnostic reproduces this with and without a public search provider. That diagnosis is not a fix. Visual Cursor/VS Code extensions, real editor-client configuration/authentication/tool execution and exact menu typography remain open. See MENU-PARITY.md for logs, retained failed probes and source links. Main installed app, credentials and recovery data remain untouched.

## Focused native Delete and text Undo boundary — 2026-10-31

Actual Pen’s Context and canvas range Delete→Undo were observed in a separate synthetic file, restored, saved privately and closed. The independent handler fixes ignored field deletion and whole-layer command routing during text editing. A scoped canvas input request reuses the text routine, composition guard and existing text-history checkpoint; deleting from newly typed text is a separate Undo step.

Executed:12 Chromium/WebKit focused-command workflows;28 text/history/paragraph model checks with105 assertions; four bundled native Edit/guide tests; physical macOS Context Delete→blur→Undo and canvas real-key range selection→Edit Delete→Undo→Redo→Cmd+Z, with exact text/node assertions (81.3s). Package quality passed; independent source review found no concrete defect. Failed probes and the distinction between a model selection fixture and physical keyboard selection are retained in EDIT-PARITY.md. Browser keyboard Undo was an open gap at this stage and is covered by the followup below. IME/read-only/Unicode/caret variants, OS service items and all remaining menu/design parity remain open. The main installed app and recovery data remain untouched.

## Pending canvas text history — 2026-10-31

Actual Pen’s controlled paste→Cmd+Z→Cmd+Shift+Z→Cmd+Z restored original/replacement/original in the owned fixture, which was restored, saved and closed. Open Pen now routes canvas keyboard history to the editor, enables Undo for pending text even with empty document history, and commits text on Escape after in-app menu focus. Existing text-step history and ordinary field Undo are reused.

Executed:18 combined Chromium/WebKit text-history/focused-command workflows; four bundled native Edit/tab regressions; physical macOS Edit Undo→Redo→Cmd+Z with exact text/node assertions (32.4s). Independent source review found no concrete regression. These checks do not establish exact typing groups, real IME behavior, OS services or whole-app parity. Detailed failures and evidence are in EDIT-PARITY.md; the installed main profile and recovery data are unchanged.

## Fractional layout fields — 2026-10-31

Actual Pen displays fractional gap and padding unchanged. Open Pen's display rounded them before the number field, also supplying a rounded prior value for editing/history. The compact/advanced flex and paired/individual padding fields now retain their actual values. The advanced variable-creation label also retains the fraction, following a source-review finding.

Executed: four browser workflows including Chromium/WebKit fractional edit→Undo/Redo→save/download inspection→reopen→paired collapse/history→create a bound variable from7.25 (32.1s). Adjacent live Space Around/HTML and padding-mode regressions pass. Isolated native display shows the expected12.5 and20.5/10.5/5.5/15.5 values. Physical native numeric input remains unverified after accessibility/pointer/focus targeting failures; operator barriers expired and the product was not patched around them. LAYOUT-PARITY.md retains these limits. The main installed app and recovery data are unchanged.

## Native workspace brand popup — 2026-10-31

Actual Pen's brand popup uses macOS menu presentation. Open Pen now uses platform menu items on desktop while preserving browser Commands and its own public links. Explicit item resources retain their action callbacks through dismissal; the initial inline approach rendered but lost callbacks in the pinned Tauri dependency. The browser/native CLI link now targets the actual fork setup guide.

Executed: six browser workspace/menu workflows and a118.2s physical native journey covering Arrow Down opening, Escape/focus return, five exact URL deliveries, theme change/restore, UI hide/restore and unchanged document selection/name/dirty state. Source review found no further concrete defect after callback retention. Failed inline-callback and normalized-root-URL fixture probes remain in MENU-PARITY.md. Other native states, exact independent-label geometry, remaining menus and overall parity remain open. Main installed profile and recovery data are unchanged.

## Desktop tool flyout spacing and selected focus — 2026-10-31

The independently implemented desktop flyouts follow the privately measured Pen spacing, check, shortcut and corner values. Checked-item initial focus now matches actual Pen. Sixteen browser workflows passed in26.1s, including remembered tool focus, Scale geometry/Undo/cancel, imports, direct Frame action, vertical rail navigation and mobile behavior. The final isolated native run passed in55.8s: UI button opening, checked Move/Scale/Rectangle focus, Scale→Move choices, Escape/trigger return and preserved selected IDs/name/dirty state. Source review found no further defect. Native operator bind expirations and inherited fixture corrections remain recorded in TOOL-FLYOUT-PARITY.md. Test placement/changelog, normal frontend/native bundle, deep strict signature and native-test exclusion passed. Exact glyphs, default Primitives catalog/Script and all untested states remain open. The installed main profile and recovery data are untouched.

## Script scalar runtime —2026-10-31

Actual Pen1.2.21 was measured with independently authored scripts, including exact zero-seed random values, native controls, raw input clamping, conversion/history and atomic source changes. Open Pen passed14 Script models (110 assertions),53 adjacent models (182 assertions),16 browser sandbox/JSX contracts and eight browser editor journeys including exact canvas snapshots. An83.9s physical native journey passed create/picker/numeric input/Undo/conversion/restoration/save/watch/error-repair/clean-state checks. A2.7s native first-save/close/Home/Recents reopen regression passed after correcting document-local absolute source resolution, and confirmed refusal outside that folder. The physical radius check caught and corrected a missed disabled flag. CLI SVG explicitly refuses unrendered Script output; snapshot export explicitly refuses unbundled linked JS.

Ref/component inputs, variables/themes, gallery, JS dependency snapshots, headless generation, conversion identity and exact remaining visual/error states are open. Native setup/save API calls are distinguished from physical controls in [Script evidence](SCRIPT-PARITY.md). No full Script or application parity claim.

## Script replacement conversion —2026-10-31

Actual Pen conversion preserves custom name, position, dimensions, rotation, opacity, clipping and Context while replacing the Script ID. The followup implements a fresh editable frame snapshot with stable Redo IDs and the existing instance/slot ownership guard.28 model cases/179 assertions and ten browser journeys passed. Two additional browser file round trips preserved quoted multiline Context and ordinary child layers with no linked source/worker. The final63.9s native physical Convert/Undo/Redo/child Width100→42/Undo sequence passed with explicit identity assertions. Full Script design and functionality parity remains open. See [Script evidence](SCRIPT-PARITY.md).


### 2026-10-31 — reusable Script component workflows

Actual Pen reference: Create Component preserves Script identity/source/raw inputs; refs replace the input object; Detach Component preserves standalone Scripts; main conversion creates a non-reusable frame and detaches instances with original IDs/inputs. Disposable probes were removed and the private reference saved clean. Open Pen now retains those links and independent URI/input claims in its existing component model and `.pen` reader/writer. Script output is derived, and source inheritance survives browser-upload detachment. Shared instance indexing now restores type transitions through Undo.

Executed:339 related model/I/O/runtime cases/1,238 assertions;14 Chromium/WebKit Script editor workflows;75.6s isolated physical native Create Component→instance count3→2→Detach Component→Cmd+Z→Convert to layers, with link/type/output assertions. Native instance creation/reselection used test APIs; named controls/shortcut used CUA. Exact component UI and reusable native save/reopen remain unqualified. Full Script and product parity remain OPEN. See SCRIPT-PARITY.md; private log:script-components-native-physical.log.


## Script component references —2026-10-31

Actual Pen's ref input stores the selected component ID and presents a two-column thumbnail picker; returned refs and converted output retain the component link. Open Pen's independent picker/materialization now has479 related model/I/O/runtime checks with1,756 assertions. Its first native round trip exposed optional undefined paint fields after reopen; a failing model test reproduced it and the corrected native44s sequence passed. Physical actions: select component thumbnail, Convert to layers, Go to main component. Test APIs supplied setup/source attachment, saves, close/Recents navigation and selection. Persisted input and regenerated120×80 linked output were asserted after reopening. Private evidence:`script-ref-native-physical.log`, `script-ref-model-regression.log`.

A fresh inspection raised `/Applications/Open Pen.app` and found the shader document with no visible macOS permission sheet. The previous prompt question was stale; no permission was changed and no recovery data was removed. This does not establish the cause of the earlier file-open wait. Full-app/Script parity, variable-bound refs and nested Script refs remain open.


## Script variable inputs —2026-10-31

Independent inputs retain graph variable identities, resolve aliases and inherited/per-node themes, and save current variable names through .pen and FIG.501 related model/interchange/runtime checks (1,830 assertions) and16 shared node-preview checks (67 assertions) passed. A33-workflow browser run and four scalar/variable journeys after helper extraction passed; the final33-workflow regression after the instance claim corrections passed in2.2m. The source review corrections and their deletion/sync/Undo cases are detailed in SCRIPT-PARITY.md.

The isolated native4m33.9s physical File/Open/chooser, number/color binding, keyboard Dark-mode choice, Undo/Redo, save/close/Recents reopen, canvas selection, detach/Undo and conversion journey passed. Runtime state and saved authored references/theme/scalars/converted children were asserted. Source/watch setup, saves and close/Recents steps used test APIs/WDIO; the named picker, native menu/chooser, keyboard, canvas and conversion steps used native input. Duration includes agent phase barriers. Wrong-API and harness-deadline failures are recorded separately in SCRIPT-PARITY.md. Native mouse submenu delivery, number-trigger accessibility, reference color/theme visual comparison and exact design remain open. Private log:`script-variables-native-physical.log`.


## Script Gallery —2026-11-01

Actual Pen’s eleven gallery insertions were measured through native controls and MCP metadata. Open Pen now bundles the corresponding MIT scripts, generated previews and OFL fonts. Shared Pen I/O accepts paint lists/assets inside object strokes and reads/writes line nodes. Native stroke variable controls are exposed beside the numeric spinbutton. Executed:321 model/I/O/runtime/font checks with1,026 assertions;24 final Chromium/WebKit gallery workflows with PNG baselines; a separate1m20.3s native insert→Undo/Redo→variable binding→disk save→Recents reopen→Convert sequence. See [Script evidence](SCRIPT-PARITY.md) for setup/API versus physical-input boundaries and failed runs. Other Goodies sections, exact previews, portable JavaScript sidecars, Snapshot/headless Script generation and full parity remain OPEN.


## 2026-11-02 — Script VM and diagnostic layout continuation

Pushed e0071d409 isolates linked Scripts in bounded QuickJS contexts, retains authored VM error locations and rejects mutable serializer transfer.39 model/runtime/JSX checks with184 assertions,32 two-engine editor/worker journeys and12 affected rechecks execute. A broader60-workflow run remains58pass/2control-timeout, with six isolated rechecks passing. Native VM qualification is open.

The next rendering correction reproduces closing-newline height collapse before changing shared line measurement, then passes234 text/layout/Script checks with1,089 assertions. Outlined diagnostic lettering reuses Core's existing path conversion, freezes measured private layout and resolves the current renderer after asynchronous preparation.11 two-engine browser diagnostic/history/Hug workflows pass; four exact diagnostic rechecks follow the reverted400-weight experiment. The200² code-panel bounds match the actual Pen export at [8,114,192,162], with3,727 runtime-error and2,026 missing-file pixels still differing. Font/icon raster is not accepted as exact. Core package build, source/Vue types, lint with existing warnings and rebuilt normal/native-test bundles pass; strict normal signing/hook exclusion pass. The main installed app/profile/recovery remain untouched. New native diagnostic/repair and remaining native screen/menu acceptance are blocked by Mac lock; automatic unlock failed.


## 2026-11-02 — Native Script diagnostic repair after unlock

The isolated afcd88ab8 candidate passes physical File→Open/picker delivery of the synthetic diagnostic fixture, real QuickJS failure frames, visible code excerpt inside its panel, disabled conversion, two native Zoom Out clicks, source-field keyboard replacement with repaired.js, enabled conversion and64px regenerated output. The observer confirms runtime/missing-source content and outlined labels. Harness:1pass2m29.9s including agent-controlled phase barriers; private script-diagnostics-native-unlocked.log. Inline native screenshot captures the runtime panel, while the missing panel is partly obscured by the inspector; fully visible paired missing-source pixels are not accepted. A stale AX ID is corrected by refreshing targets, without a product change. Mac lock is cleared; full parity and remaining native states remain open.


## 2026-11-02 — Centered floating/menu zoom

Native diagnostic inspection exposes content drifting horizontally after Zoom Out with the left sidebar visible. The UI passes a window-space center to Core's canvas-local zoom operation. Existing viewportCanvasCenter supplies the required coordinates; three UI callers now use it. New regressions reproduce a112.21354-world-unit center shift before the correction in both engines. Afterward11 browser checks pass:four floating/menu zoom-in/out center invariants across Chromium/WebKit plus seven existing viewport/renderer checks.

The rebuilt isolated native candidate physically opens the diagnostic fixture, executes two Zoom Out button clicks and repairs its source field. The native observer retains exactly {x:100.1796875,y:100} as zoom changes1→0.5625;1pass1m21.1s including agent-controlled phase barriers. The saved native screenshot shows both diagnostic panels fully visible and the excerpt inside its code panel. Private evidence:script-diagnostics-native-zoom-center.log and native-script-diagnostics-zoom.png. Native dropdown zoom actions, split-view/rulers and exact native diagnostic pixels remain open.

Per the owner's explicit cost instruction, GitHub Actions is disabled and read back across all200 current owned repositories (198 personal,2 THEFT-DEV).195 settings change;5 were already disabled. All five active workflow statuses are scanned with pagination across all200:zero runs andzero scan errors. A fresh inventory finds no unverified new repository. Workflow files/history/artifacts remain preserved. Private receipts live in local-evidence/github-actions-disable-2026-11-02/. Future new repositories and past billing are outside this verification. Local checks continue.


## 2026-11-02 — Native fractional inspector input and persistence

The isolated875fcdc18 candidate passes gap12.5→7.25 and left padding20.5→33.25 through CUA native keyboard input, each with actual Cmd+Z/Cmd+Shift+Z restoration. Fixed gap radio→Tab enters its number editor; two Tabs enter left padding. Harness Save, native WebView close/Home/Recents reopening and final assertions retain7.25/33.25/10.5/5.5/15.5.1pass1m22s including operator barriers. Setup/Save are test APIs; close/reopen are WebDriver UI controls; numeric input/history are CUA actions. Private log/screenshot:native-fractional-layout-current.log and native-fractional-layout-reopened.png. Exact child geometry, scaled units and other inspector states remain open.


### Fractional geometry and native raster reference —2026-11-02

The broader native fractional edit/history/save/reopen probe asserts exact children33.25/5.5/30/30 and70.5/5.5/30/30, matching settled actual Pen bounds. Compatible GPU export independently matches the owned actual Pen300×100PNG with0raw RGBA differences in WebKit and the native export API. The initial CPU37pixel mismatch and rejected1×CPU226pixel experiment remain recorded. Chromium SwiftShader has at most one RGB-step difference; headless CPU output remains unchanged. GPU-dimension failure reproduces before the software fallback and its two-engine repeat passes. These are named solid-rectangle/native-API receipts, not full raster parity or physical Save-panel execution. Image matcher settings alone do not prove raw antialiased edge equality; see EXPORT-PARITY.md. The cleanup/native rebuild repeats the exact PNG match.12final export/diagnostic delivery checks and8rebuilt-Core checks/63assertions pass. The wider111-check run retains74passes/four failures/33not-run; controlled preceding-renderer checks reproduce the two Chromium baseline failures. Unreviewed inspector/image baselines remain unchanged. Source/Vue/test types, lint(existing warnings), architecture/placement, normal signature and test-hook exclusion pass; see EXPORT-PARITY.md for the evidence limits.


### Context disclosure and first-line restoration —2026-11-02

Actual Pen native Context editing and MCP readback retain the six-line owned value and return its textarea to the first line after blur. The independent regression reproduces scrollTop248 in both engines before the blur reset.16 Context/export/rename/history workflows pass after the fix. The settled isolated native repeat accepts physical typing/Tab, observes56→80px sizing and scrollTop0, then retains every line through disclosure collapse/reopen and save/Home/Recents reopen. Final hovered unfocused border is#3F3F46; insets16/14, trigger22, type11/16 and padding3/8 match measured reference values.24.9s includes operator waiting. Earlier opening-animation and pre-reset screenshots remain unaccepted. Manual resize dragging, full inspector pixels and remaining states stay open; see CONTEXT-PARITY.md. Source/Vue/test types, lint(existing warnings), architecture, placement, docs/changelog, normal/native-test packaging, strict normal signature and hook exclusion pass. Source-only review finds no further concrete regression; it is not additional runtime proof.


### Inspector container geometry and rim —2026-11-02

Actual Pen's installed1.2.21reference layout specifies221px and window insets8/58/8. The calibrated isolated native observer executes{x1267,y58,w221,h866} at1496×932and Context191px. A first driver request yields748×466, so its missing-desktop-inspector result is retained as a probe failure; calibration follows the observed2×ratio. Review catches an obscured inset ring, confirmed by native edge39/39/42matching the fill. The corrected non-interactive overlay retains geometry and produces edge55/57/63/interior39/39/42, matching the reference rim composition. Shared section insets/heading heights/type, exact other row pixels and native menu/type variants remain open. Actual Pen's inspector web-import action enters browser import/Coding Mode; Open Pen lacks that action, and ordinary Browser preview is not equivalent. The owned reference rectangle is removed and its original fixture is saved clean. 16 browser interaction checks pass after the overlay fix. Source/Vue/test types, lint(existing warnings), architecture, docs/changelog, normal/native-test packaging, strict normal signature and test-hook exclusion pass. Source-only review finds no further concrete defect; see INSPECTOR-PARITY.md for the limits.


### Compact inspector shared rows —2026-11-02

The independently implemented feature theme uses measured section slots and preserves generic/unselected/Frame-preset styles. Native rectangle measurements assert Alignment169/h76, Position245/h106, Layout351/h114, Appearance465/h76, Fill541/h76, Stroke617/h39 and Effects656/h39, with11px/500/RGB200 headings, Context191px and zoom gap8px. The initial Layout+2/Fill+4 results are corrected by the measured6px checkbox margin and the public merged `item` slot. Code begins695 but remains30px short of the reference because inspector web-import/Coding Mode is missing. Exact whole-panel pixels, other types and remaining states stay open. The expanded55-workflow browser run passes in3.8m; the earlier broader failed runs retain their status. The normal package builds, passes strict signature verification and excludes native test hooks; source/Vue/test types, lint (existing warnings), architecture and test placement checks pass. See INSPECTOR-PARITY.md.


### Inspector collapse continuation — 2026-11-02

Native actual Pen single/multi collapse, selection changes and clear/reselect behavior are observed. Open Pen's new compact header toggle retains Context and property state, hides the body accessibly, shrinks the floating dock to40px and returns zoom to the right edge. Physical native click and layer-name→Tab→Enter restoration execute with unchanged document version/selection and retained Context. Source review preserves existing expanded multi-selection actions. One browser run retains21 passes/one WebKit blend-menu failure; three focused repeats pass, without reclassifying that run. The final26-workflow Chromium/WebKit regression passes; normal79.34MiB packaging, strict signature and native-test-hook exclusion pass. See INSPECTOR-PARITY.md for fixture/setup failures and untested states. Full parity remains open.


### Inspector browser entry continuation — 2026-11-02

The missing native desktop Code action now toggles the existing browser. Three preview checks and one editable-import native journey execute through it, including real navigation/history/capture/Undo and editable import/refusal/text editing/FIG save/reopen. A separate physical open/close preserves selection and document version. Code measures y695/h136 in the calibrated rectangle fixture. Actual Pen's mode is a retained preference, defaulting to split view; earlier observations with saved Coding Mode enabled do not establish a forced entry mode. Open Pen's browser modes, remembered page, landing/toolbar/dock/header design and responsive import layout remain open. The14-workflow browser regression, source/Vue/canonical test types, lint(existing warnings), architecture, normal79.34MiB package/signature/hook checks pass; see BROWSER.md.


### Browser keyboard ownership continuation — 2026-11-02

The native before-fix regression demonstrates toolbar-focused ArrowRight/Delete/R editing the design and changing tools. The shared input-surface guard preserves document/layers/selection/tool while browser-focused. Four native preview checks, one editable-import journey and a separate physical keyboard journey pass; canvas Delete→Undo remains available after closing. Native clipboard and other browser modes remain untested by this unit. The68-workflow browser run, two clipboard-cut model checks, scoped static and normal package/signature/hook checks pass; see BROWSER.md. Full parity remains open.


### Coding Mode continuation — 2026-11-02

Five native preview checks and one editable-import journey pass with Mode transitions, real page history, capture/Undo and FIG reopen. The mounted canvas/renderer and document/selection are retained; mode survives dock close/reopen. Final physical open→expand→split→close asserts a58px expanded top,8px sidebar gap, fixed384.796875px sidebar and unchanged document state. Earlier sidebar shrink, quantization and physical/layout failures remain documented. Source/Vue/canonical test types, lint(existing warnings) and architecture pass; the39-workflow browser run, normal79.34MiB package, strict signature and test-hook exclusion pass. Remembered page after closing, richer landing/toolbar, responsive import layout and untested mode/persistence/focus states remain open. See BROWSER.md.

### Remembered browser continuation — 2026-11-02

The native close→null child→reopen path restores the loaded page and phone width, preserves document version/selection, then captures/undoes it. Six preview checks, including16 startup/status/close cycles, and the separate editable-import/FIG reopen journey pass. Physical address/Phone/Close/reopen/final-Close returns390×742px and49,062PNGbytes with unchanged document state. Browser-domain17 tests/63 assertions pass. Ownership guards prevent an unopened controller retaining another document's page; the macOS native URL read handles startup nil safely after an observed Wry abort. Earlier failed runs retain their status. Cross-close history/forms/scroll, restart and multi-document native behavior and the remaining design/import gaps stay open; see BROWSER.md.

Remembered-browser final local gates:14 frozen-source Context/viewport browser workflows pass. The prior12-pass/one-module-failure/one-not-run run overlaps source-formatting cleanup and retains that separate status. Source/Vue/test types, lint(existing warnings), architecture, docs/changelog, normal79.34MiB/native-test85.89MiB packages and strict normal signature/test-hook exclusion pass. Full product parity remains open.

### Inline browser and landing continuation — 2026-11-02

Actual Pen's packaged toolbar/landing tokens and live page-close/address-focus behavior guide the independent browser theme.22 domain tests/85 assertions, seven native preview checks, separate editable-import/FIG reopen and a physical bare-local-address/Phone/page-close/dock-close journey pass. Measurements include43px toolbar,28px/14px-radius address field and28×20px viewport capsule. The physical390px page yields58,019PNGbytes with unchanged document state. Before-state and stale-poll failures and a missed-ready manual timeout remain recorded. Element picking stays visibly unavailable; persistent history, richer menus/screenshot variants, responsive import layout and exact remaining pixels/states are open. See BROWSER.md.

Inline-browser final local gates:14 frozen-source browser workflows and scoped static/docs/changelog/package/signature/hook checks pass. Normal/native-test packages are79.34/85.89MiB. Both native landing screenshots are visually inspected; whole-product pixels and the remaining menus/functions remain open.

## Browser completed-visit history — 2026-11-02

Against actual Pen1.2.21 facts, Open Pen now exposes up to50 unique recent pages, a measured history popup, revisit/remove and persistent Clear All actions. Native completed-page delivery is editor-only, bounded and serialized; generation barriers retain new visits and reject stale deleted entries.42 domain/link-queue tests/154 assertions and two storage-owner lint tests/six assertions pass. Three native history, seven preview and one editable-import checks pass; native editor reload restores saved history and retains deletion across another reload. A39.8s physical menu/revisit/remove/clear/close journey preserves document version/selection and measures320px width,1px border,8px corners,28px rows and11px type. The normal79.40MiB package passes strict signature/test-hook checks.14 final browser regressions pass after a13-pass/one WebKit click-timeout run and a two-engine isolated export recheck. One earlier native combined run has two passes/one webview-message failure; its cause is unqualified. Full parity remains open. See [browser evidence and limits](BROWSER.md).

## Browser selected elements — 2026-11-02

Actual Pen's paragraph selection and measured packaged declarations guide an independent picker, ancestor navigation, selected-style projection, selected-subtree import and viewport-bound selected PNGs. A native journey executes image and editable import/Undo, green edge pixels without picker chrome, held same-URL reload and expired/offscreen selection refusal. Physical selection/cancel/close initially reveals the native view covering new controls; the paused-frame regression fails before microtask-based bounds updates and passes afterward. The corrected51.1s physical journey shows29px breadcrumbs and a33px style bar with11px text and no document/selection change.54 domain/link-queue/yield/image tests with192 assertions and24 browser workflows pass. The final image-density mapping has unit coverage and a signed normal build; its updated native dimension assertions remain pending an unlocked Mac. The saved-import native run initially times out at FIG reopen; the shared frame wait gains a fallback, and the native round trip passes6.4s with frames deliberately paused. The normal80.30MiB package passes strict signature and test-hook checks. The latest responsive Import treatment remains physically unverified because the Mac locks during that check. Offscreen/full-page capture, menus/zoom, clipboard/actual OS keys and full parity stay open. See [browser evidence](BROWSER.md).


## Browser screenshot scopes — 2026-11-02

The independently implemented Full Page/Visible Area menu and direct selected camera carry native PNGs with captured CSS dimensions. A real1800CSSpx full-page journey verifies joined slice dimensions and sampled pixels, a single first-slice fixed header, scroll restoration,40px page-root placement, Undo and Redo. A separate cancellation journey preserves the design and restores scroll; both pass5.8s after source-review corrections. The native selected journey additionally verifies a visible fixed80×50 card and a fractional-edge121×1201 tall card19.4s. The physical67.3s selection/expand/restore/stop/close journey verifies compact and wide Import geometry and visible control rows.61 focused tests/231 assertions, two Rust tests and22 browser workflows pass. Seven native preview and one editable import/FIG reopen check pass. After correction of test-owned recovery/Home setup, all three history checks pass42.5s; earlier failures remain recorded. The signed normal80.84MiB package excludes native-test hooks. Nested/sticky/timer/zoom/monitor variants, screenshot-menu pixels, clipboard/OS keys and full parity remain open. See [browser evidence](BROWSER.md).


Screenshot-popup follow-up: the native overlay-focus regression fails before the correction and all seven preview checks pass5.1s afterward. The final physical menu journey passes21.4s, measuring128×66/r6/border1, two28px rows and11px/16px medium light text on the dark panel, with real Escape dismissal and no document/selection change. Earlier animation/theme/dismissal failures are retained. The page backdrop behind open editor popups, light menu appearance, zoom/More actions and full parity remain open.

The final normal80.85MiB package includes the focus/theme follow-ups and passes signature/test-hook checks. The fresh combined native run still ends one spec passed/four failed across shared workers; isolated receipts above are not an all-native-suite pass.
