# Running tests

From a source checkout, use Node.js **22.19+** and install the pinned development
dependencies with `npm ci`. Tests use local fixture models; they do not need
provider credentials.

## Run one section

```sh
npm run test:list
npm run test:ui
npm run test:permissions
```

| Command | Coverage |
| --- | --- |
| `npm run test:storage` | SQLite workspaces, history, publication and concurrent writes |
| `npm run test:plans` | Plan drafting, recovery, task guidance and navigation |
| `npm run test:work` | Work setup, task delivery, reviews and completion |
| `npm run test:learning` | Lessons, exercises, saved changes and learning memory |
| `npm run test:ui` | Home, layout, controls, help, repaint memory and test-runner coverage |
| `npm run test:sessions` | Pi conversations, prompts, routing and runtime lifecycle |
| `npm run test:permissions` | Tool policy, approval dialogs and permission gates |
| `npm run test:editors` | Editor companions, bridges, RPC and executable integration |

Forward Node test options to narrow a section or change its reporter:

```sh
npm run test:ui -- --test-name-pattern=Home
npm run test:permissions -- --test-reporter=tap
```

## Run everything

```sh
npm run check
npm test
```

`npm test` runs the named sections **one at a time**, stopping at the first
failing section. Each section uses at most **two test-file workers**, rather
than Node's CPU-count-based default. Some integration tests also spawn helper
processes. Much of the suite initializes real Pi sessions and SQLite stores;
limiting parallelism reduces CPU pressure, not the underlying test coverage.

The assignments live in `test/scripts/suites.ts`. Add every new `*.test.ts`
file to exactly one section. The runner rejects missing, duplicate and
unassigned files, including when only one section is requested.

## GitHub CI

The **CI** workflow runs on pull requests, pushes to `main`, and manual dispatch.
Feature-branch pushes do not also start a duplicate push run. Type checks run
first, followed by separately labelled test sections, with up to eight section
jobs running concurrently on separate GitHub-hosted runners. Each section still
uses two test-file workers; local runs remain sequential by section. All sections
must pass the existing **checks** gate.

CI uses Node **22.19.0** and explicitly selects **256-colour** terminal output.
To reproduce that colour mode locally:

```sh
PI_TRUE_COLOR=0 npm run test:ui
PI_TRUE_COLOR=0 npm run test:work
```

Use `PI_TRUE_COLOR=1` for truecolour output. Rendering assertions should respect
the selected mode: distinct RGB colours can quantize to the same terminal
colour. Overlay dimensions can also vary with host path lengths; check their
placement and bounds rather than assuming one tab must always be taller.

PR checks do not build or publish releases. Tag publishing reuses the same
checks before building release packages; see [releasing.md](releasing.md).
