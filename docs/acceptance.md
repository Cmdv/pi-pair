# Stage 6 acceptance record

**Stage 6 is in progress, not live-accepted.** This record distinguishes automated
checks, native startup fixtures and human editor/terminal walkthroughs. A passing
fixture is not a release or a completed walkthrough. The current declared target
is **Pi SDK/TUI 1.4.0**, pinned exactly after your latest-stable decision. Earlier
1.3.0 results below are historical, not evidence for the new target.

## Historical Ghostel setup slice

- Baseline: `3b3a735` (completed VS Code bridge-only trim).
- Under test for this first slice: that baseline plus the uncommitted Ghostel
  first-launch preflight.
- Environment: macOS arm64, Emacs 29.4, Ghostel 0.59.0 and its real native module.
- Scope: prepare a missing module before creating Pair resources, preserve
  Ghostel's setup policy, and leave an available module alone. Setup errors,
  skip and cancellation have recovery without a broken Pair launch.
- This first slice did not upgrade dependencies or the SDK, publish anything, or
  change your Emacs configuration. The later packaging slice upgrades the SDK.

### Automated evidence for the first slice

All results below were run by the assistant, not reported as human acceptance.

| Check | Result | Boundary |
| --- | --- | --- |
| `emacs -Q --batch -L editors/emacs -l test/emacs-setup.el -f ert-run-tests-batch-and-exit` | 8/8 passed | Setup/exec are stubbed; real Pair listeners and cleanup. Covers success, policy/skip, failures, quit, unavailable API/module support, invalid launch, retry and subsequent launch. |
| `node --test test/emacs.test.ts` | 2/2 passed | Includes existing Emacs review, focus/leader, source/diff, authentication and dirty-buffer checks plus the setup tests. Does not establish graphical UI acceptance. |
| `npm run check` | Passed | Historical root TypeScript check against SDK 1.3.0. |
| `npm test` | 584/584 passed in 21.926s | Full automated suite, including the batch setup coverage. Run under a 60s process-group watchdog. |
| Launcher byte-compilation | Passed | Batch Emacs with `byte-compile-error-on-warn` enabled and a temporary output destination; no compiled file left in the checkout. |
| Diff, whitespace and documentation checks | Passed | `git diff --check`, final newlines/whitespace for all seven slice files, Markdown links/fences and `sh -n` for the native-fixture example. Includes the untracked files. |
| Opt-in native fixture, module initially missing | Passed in a fresh Emacs | Real Ghostel installer/loader, real native module and PTY execution. Download bytes are seeded from an installed local library; prompt choice is automated. |
| Opt-in native fixture, module already available | Passed in a separate fresh Emacs | No setup prompt/download. Both native cases launch two independent terminals, verify literal argv through a fixture executable, and retire their listeners. |

The native checks use a fixture Pi executable, not real Pi or a model. They copy
the module only into a temporary directory and do not use the live Emacs bridge.
They prove neither an actual network download/build nor graphical rendering,
interactive setup consent, or the complete Pair UI. Mocked failures do not prove
unsupported platforms have been exercised on real machines.

### Repeating the native fixture

From the checkout, set `GHOSTEL_LISP` to the installed Ghostel Lisp directory,
`COMPAT_LISP` to its installed compat dependency, and `GHOSTEL_NATIVE` to an
existing native library. These are test inputs, not Pair configuration. No
personal path is embedded in the fixture or installation instructions.

```sh
(
  for state in missing available; do
    PAIR_TEST_MODULE_STATE="$state" \
    PAIR_TEST_GHOSTEL_MODULE="${GHOSTEL_NATIVE:?Set the installed native library path}" \
      emacs -Q --batch \
        -L "${COMPAT_LISP:?Set the installed compat Lisp directory}" \
        -L "${GHOSTEL_LISP:?Set the installed Ghostel Lisp directory}" \
        -L editors/emacs -l test/emacs-native.el \
        -f ert-run-tests-batch-and-exit || exit "$?"
  done
)
```

Each case needs a **fresh Emacs process**: a loaded native module cannot be
unloaded to simulate first use. The recorded runs used a 25s process-group
watchdog per process. The fixture deliberately does not join the default suite,
which must not depend on a developer's Ghostel installation.

## Current packaging and Pi 1.4.0 evidence

Baseline `3b3a735` plus the uncommitted Task 4 changes. These results were run by
the assistant on macOS arm64, not reported as human acceptance. No release was
published and no changes were staged or committed for this slice.

- SDK/TUI peer and development pins are exactly **1.4.0**, checked against npm's
  stable tags. The lockfile and installed dependency graph match; unrelated
  dependency resolutions were preserved. There is no floating-latest range or
  compatibility layer for the old target.
- Root/editor/protocol guides now describe indexed Plan/Work/Learn, explicit
  startup and stop, current permissions and the source/diff-only companions.
  Zed is explicitly unimplemented. Local investigation notes are not distributed.
- Backend npm files are limited to runtime/protocol sources, all four Emacs
  libraries, public guides and licenses. The VS Code companion remains a separate
  VSIX; its build/test scaffolding is not shipped in the backend.

| Check | Result | Boundary |
| --- | --- | --- |
| `npm ci --ignore-scripts --no-audit --no-fund` | Passed | Installs the reviewed lockfile with SDK/TUI 1.4.0. |
| `npm run check` and `npm --prefix editors/vscode run check` | Passed | Root and companion TypeScript checks on the new target. |
| `npm test` | 584/584 passed in 22.059s | Full automated suite under a 70s process-group watchdog covering the combined checks/build command. Not graphical acceptance. |
| `npm --prefix editors/vscode run package` | Passed | Clean build; actual VSIX has 19 ZIP entries, reported as 40.79 KB. Manifest has only Start and temporary-highlight dismissal; no retired frontend modules/assets or reverse-note callers. |
| Actual `npm pack --json --ignore-scripts --pack-destination …` and artifact inspection | Passed | Inspected 149 files, 399,417 compressed bytes. Required entry point, protocol, four Lisp libraries, public docs and licenses present; no local plans, backups, sessions, logs, tests, VSIX or obsolete frontend output. Built before this evidence entry was added. |
| Backend tarball installation in a fresh prefix | Passed | Runtime dependencies installed without development dependencies or another Pi host. No checkout imports. |
| Separate Pi 1.4.0 installation and `pi install <installed-backend>` | Passed | Independent host prefix, home, agent configuration and workspace. Actual CLI reports 1.4.0 and registers the installed backend path. |
| Installed SDK lifecycle probe | Passed | Normal resource discovery loads installed `src/index.ts`. Ordinary startup and session restoration stay off; explicit start/stop/resume and pair-flag binding work; ask policy, unsent draft and native tools are preserved. Headless UI bindings only. |
| Installed Emacs libraries in `emacs -Q --batch` | Passed | All four installed libraries load without the checkout and without initializing Ghostel. This is not an installed graphical launch. |
| `git diff --check` | Passed before this ledger update | No unchanged project checks were rerun merely to prepare this record. |

The backend installed offline from its tarball. A completely offline **host**
installation was not established: npm's cache lacked a host dependency, so the
separate Pi host was installed from the registry in a fresh prefix.

The installed SDK probe used fake UI bindings and separate UI contexts per
session, not a terminal renderer. A provider-call tripwire remained unused: no
model calls or provider credentials were involved. It did not exercise actual
keys, graphical rendering, editor connections or edit approvals. The real native
module evidence above remains separate from this installed-library load check.
This ledger entry was added after the artifact/runtime checks; it changes only
documentation, not the tested runtime or manifests.

## Live acceptance ledger

No live walkthrough has been recorded for this revision. Version/platform fields
must be collected from the actual session before a row can pass.

| Surface | Package/revision and environment | Steps actually exercised | Live result / blocker |
| --- | --- | --- | --- |
| Emacs / Doom + Ghostel | `3b3a735` + Task 4 changes; macOS arm64 / Emacs 29.4 / Ghostel 0.59.0 for automated/native checks; Doom session not measured | Native fixtures and installed-library batch load only; no real-user UI walkthrough | **Not performed.** Needs the installed add-on, real Pi 1.4.0, default permission configuration and interactive first-use setup. |
| VS Code | Companion 0.1.0 built from the current working tree; actual installed VS Code/editor versions not collected | Fresh VSIX built and inspected; no graphical installed-companion walkthrough | **Not performed.** Artifact checks are not editor acceptance. |
| Plain terminal, no editor bridge | Backend 0.1.0 / separate Pi 1.4.0 install on macOS arm64 for the headless probe | Installed SDK control flow only; no real-terminal walkthrough | **Not performed.** Must exercise the real terminal, launch/start/stop/resume and unavailable editor capabilities. |

Zed has no implemented companion and is not presented as accepted or supported
by this ledger. There is no tmux walkthrough.

## Remaining Stage 6 work

- With you, complete installed-companion and plain-terminal walkthroughs; record
  actual editor/runtime versions and platform rather than inferring acceptance
  from the headless checks. Interactive Ghostel setup, including real download or
  compilation where required, is not established by the seeded native fixture.
- Record launch, focus/keys and retained drafts; navigation;
  notes/history across a fresh session without the originating Pi file;
  source viewing/highlights; read-only diff approval/rejection; dirty-buffer,
  disconnection and cancellation safety; and the learning journey.
- Include deletion, saved task Waves, quarter-step approval progress, pinned
  controls, overflow/narrow layouts, explicit code-check Next and single-attempt
  grading in those live walkthroughs. None is marked live-accepted here.
- Recheck the separately documented focus-sensitive permission freeze if it
  recurs. This setup change does not establish that freeze is fixed.
