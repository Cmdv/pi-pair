# Review loading and hidden transcript rendering

Investigation and scoped implementation against the installed Pi / pi-tui
**1.5.0**. Pair remains a Pi extension; no SDK/RPC migration was selected. The
covered-transcript gate below removes hidden rendering work, but does not
establish which component dominates live input latency.

## Activity viewport and Work scroll frames

`src/view/shell/frame.ts` already allocates Activity/Next outside the chat lane.
The former Activity-specific tail memory nevertheless froze the first chat row
when that allocation changed. The lane now uses its ordinary follow-end rule:
shrinking/growing the viewport keeps the last row visible while at the tail;
explicit wheel/page reading keeps its existing message/row anchor instead.
Native selection receives that same resized viewport.

A CPU sample of fast Work scrolling also showed repeated history projection in
`src/core/work/presentation.ts`. `src/app/workspace/queries.ts` now shares the
Work/context projection within one synchronous UI pass, alongside the existing
presentation/catalog caches. Nested drawing shares the result; the cache ends
with the pass. Execution authority and reads outside drawing remain uncached.

A local real-Pi fixture measured 400 messages with 12 paragraphs each, 130 columns,
40 terminal rows, and 100 wheel-event/frame pairs (53-row deltas, up then down):

| Operation | Before | After |
|---|---:|---:|
| Mean wheel handler | 2.04 ms | 1.61 ms |
| Mean frame render | 16.14 ms | 11.46 ms |
| Whole 100-event loop | 1,818 ms | 1,307 ms |

These are single-run synthetic measurements, not a live terminal latency claim.
Regression checks cover batched versus individually drawn wheel events, monotonic
rapid scrolling, scoped projection reuse/freshness, tail following and explicit
reading anchors as Activity/Next changes height. Message paint/copy caches, native
Pi scroll handling and request execution are unchanged.

### Follow-up: share the complete native draw

Restarting did not remove the reported fast-scroll lag. A fresh fixture profile
showed that prompt measurement and Pair's overlay each opened their own UI pass:
one screen draw reopened SQLite ten times, despite each individual pass caching
its reads. Saved-data reads dominated much of both paths.

`src/integrations/pi/layout.ts` now brackets Pi's synchronous `doRender` through
the existing reload-safe method dispatcher. `src/view/shell/view.ts` uses that
boundary to share presentation reads across prompt measurement, native layout
and overlay composition. Card-read markers are also shared within that pass;
each caller still receives its own mutable Set. The scope ends even on errors,
so the next frame sees new history and markers. Writes, execution authority,
storage validation and reads outside a UI pass are unchanged. Pair Off and
foreign UI bypass the scope; disposal removes the frame callback. If Pi lacks
that private hook, the existing smaller per-operation scopes still work.

The same 400-message × 12-paragraph fixture at 130 columns/40 rows, with ten
warm-up events and 150 measured wheel(-3)/draw pairs, measured:

| Operation | Before | After |
|---|---:|---:|
| Mean frame draw | 10.50 ms | 5.57 ms |
| p95 frame draw | 12.43 ms | 7.43 ms |
| Checked SQLite opens per draw | 10 | 3 |
| Catalog reads per draw | 4 | 1 |
| Card-marker reads per draw | 2 | 1 |

The wheel handler stayed around 1.6 ms. These are single-run, CPU-profiled
fixture measurements including native layout/prompt and the Pair overlay, not
terminal diff/write or live Emacs latency. Existing regressions now check one
catalog/marker read per frame, marker isolation/freshness, failed-pass cleanup,
and the complete frame boundary through Pi's real TUI proxy, reload and disposal.
No new test definitions were added. Live fast-scroll feel remains to be checked.

### Follow-up: use Pi's geometry-only wheel path

The live report persisted after restarting. The installed Pi **1.5.2** retains
its message components and cached Markdown rows. Its `ScrollView.scrollBy`
updates existing geometry and queues a render; wheel packets are accelerated
before dispatch and renders are coalesced. Pair uses that same fullscreen
terminal writer: it diffs visible rows and emits changed rows in one synchronized
output buffer. There is no separate native terminal-scroll shortcut to copy.

Pair nevertheless resolved the side-lane identity through saved-data queries on
**every** wheel packet, even when the last layout already supplied the exact
viewport key. Its scrollbar activity callbacks also ran full review validation.
A 100-packet fixture burst with Changes open took 187.92 ms and 1,400 SQL prepare
calls; the geometry-only path took 0.34 ms and zero SQL prepare calls. With the
pane folded, the same input-only measurement was 128.33 ms / 1,000 calls versus
0.15 ms / zero calls. These are synthetic burst timings, not terminal latency.

`src/view/shell/view.ts` now scrolls the known painted lane and queues paint.
`src/view/shell/frame.ts` uses that same lightweight callback for lane scrollbar
activity. Every delta still accumulates and clamps against the last layout;
review validation is deferred to the queued frame, not removed. Other actions
retain their existing validation, and ordinary non-scroll frames do not gain
extra review reads. Presentation caches still end with each drawing pass.

A second check used the actual installed **1.5.2** `TuiAltScreen`, including raw
mouse decoding/acceleration, its frame scheduler, visible-row diff and output
buffer construction. A no-op terminal counted bytes instead of displaying them.
Native Pi retained its real message components; Pair rendered the real fixture
view (with Changes open) inside that writer. Both used the same 400-message,
10-paragraph history, 130 columns, 40 body rows plus a two-row dock, and 120
frames of eight wheel packets, reversing direction every 15 frames:

| Operation | Native Pi | Pair after this change |
|---|---:|---:|
| Mean decoded wheel packet | 0.010 ms | 0.017 ms |
| p95 decoded wheel packet | 0.016 ms | 0.021 ms |
| Mean frame CPU including diff/output construction | 1.99 ms | 6.14 ms |
| p95 frame CPU | 2.31 ms | 6.94 ms |
| Mean output bytes per frame | 8,129 | 10,621 |
| SQL prepares during the 960 input packets | 0 | 0 |

The check verified that wheel input changed the actual screen and that all 960
packets reached Pair. This is not pixel-identical UI or a live emulator/PTY
benchmark: Pair has additional chrome and saved-data work, and its fixture
render is embedded in the writer rather than a complete interactive host.
Pair still has a frame-cost gap; this slice removes per-packet I/O, not that
remaining gap. Existing regressions now assert zero saved reads during wheel
bursts both with and without Changes, followed by fresh reads in the queued
frame. No new test definitions were added. Live fast-scroll feel still needs
verification in the user's terminal.

## What is loaded versus what is displayed

- **Displayed:** Changes shows one selected handback. Its file list is not
  virtualized: `src/view/work-changes.ts` builds all matching file rows, and
  `src/view/frame.ts` clips them to the viewport afterwards.
- **Restored:** `Shell.reviewBatches` in `src/shell.ts` lazily initializes the
  ledger for a Work/context, but restores **all saved batches for that context**,
  not just the selected handback. Their before/after snapshot strings remain in
  the ledger until it is cleared. Live batches can also retain captured slices.
- **Active comparison:** `src/view/review.ts` holds the selected handback's
  comparison inventory. Only the explicitly opened comparison is sent to the
  native editor. `src/view/review-text.ts` caches one terminal patch and one
  width/theme-dependent wrapped layout, not patches for every handback.
- **Storage:** snapshots now reside in `.pi/pi-pair/workspace.sqlite` separately
  from Work metadata. UI passes reuse an immutable, file-versioned presentation
  without review payloads; selected Work/context reviews are restored separately.
  Full `WorkspaceStore.inspect` remains uncached and validates all saved reviews.
  See [Workspace performance](workspace-performance.md) for current limits.
- **Limits:** the 8 MiB retained-content budget in `src/core/reviews.ts` is per
  saved handback. It is not a total heap limit and does not bound all live slices,
  transcript objects, or transient parses.

Before the SQLite switch, a read-only local sample contained 2,755,454 bytes of workspace JSON, six saved
handback batches and 65 comparisons. Before/after text accounted for 2,478,790
bytes. Twelve isolated parses had a median of 4.97 ms and a maximum of 5.61 ms.
These are disk inventory / parse measurements, **not live heap measurements** or
end-to-end arrow-key timings. Older report-only handbacks need not have saved
snapshots, so the saved-batch count is not the total number of report entries.

## Why covering Pi's transcript was not enough

Pair is a non-capturing overlay, not a replacement for Pi's base layout.
`boundChat` in `src/view/pi-layout.ts` keeps the native chat viewport mounted and
adds its π header. Before the gate below, it also left all native transcript
rendering active. `watchLayout` receives the underlying lines at overlay
composition time; by then Pi has already rendered them.

The installed source confirms the order:

1. `node_modules/@earendil-works/pi-tui/dist/tui-alt-screen.js`, `doRender`:
   `renderLayoutFrame(root, ...)` runs before `compositeOverlays(...)`.
2. `node_modules/@earendil-works/pi-tui/dist/layout.js`: scroll content is laid
   out/rendered before clipping. Its component/width cache lasts one frame.
3. `node_modules/@earendil-works/pi-tui/dist/tui.js`, `Container.render`:
   iterates its children. Individual child components can cache their content;
   this does not mean all Markdown is reparsed on every frame.
4. `node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/interactive-mode.js`:
   assistant and tool events continue updating native transcript components.
   `components/tool-execution.js` also does some display preparation on updates,
   independently of a later screen render.

Thus an overlay alone does not eliminate native layout/render work. Its share
of the reported live lag remains unmeasured. Pair has its own costs too:
`src/view/conversation.ts` still walks and orders source entries. The main Work
conversation now uses the measured window described below instead of assembling
all painted and copy rows on every frame.

## Can the native conversation be suspended?

**Its presentation can be made dormant; the agent/session must remain active.**
Pair still needs streaming events, tool results, history and the real prompt.
Disabling the session, discarding messages, or stopping all TUI renders would
break those requirements and would also affect Pair.

Pi 1.5.0's `ExtensionUIContext` has no public transcript-suspend method. Hiding
the working indicator or hiding Pair's overlay is not such a method. Pair
isolates private native-layout access in `src/view/pi-layout.ts`, including the
presentation gate described below. An explicit Pi visibility/suspension API
would still be the more durable solution.

A safe gate must retain the prompt, status and native dialogs; restore current
chat on π, Pair Off, disposal/reload and native-only navigation; preserve scroll
and selection; and fail back to the normal native UI if the layout is unknown.
Skipping hidden painting alone would not stop all native component preparation
or reclaim the retained transcript. Deferring that work requires a separate
catch-up/rebuild design in Pi itself.

## Chosen direction and implemented gate

Keep the current extension and the user's Pi/package setup. Validate supported
Pi releases rather than introducing an embedded engine. Tool approval and
package UI compatibility are separate concerns: restricting model tool calls
does not suspend loaded extensions' event handlers, UI or background work. This
performance slice does not change tool policy or ordinary Pi outside Pair.

On the recognized fullscreen layout, `coveredChat` in `src/view/pi-layout.ts`
gates only the transcript child renderer while Pair covers it. It returns no
transcript rows and updates only viewport height during that hidden layout;
feeding an empty document into normal scroll bookkeeping would otherwise reset
the native scroll position and follow-end state. The real document, viewport,
invalidation and event updates remain intact. No whole-transcript render cache
or second viewport is added.

`src/view/view.ts` enables the gate only while Pair's overlay is visible on a
non-π page, with neither a foreign dialog nor a capturing native overlay active.
π, Pair Off, native dialogs/search and disposal restore normal rendering. The
next visible frame renders current content at the current width, including
updates received while covered. The prompt, status and other dock widgets are
never gated. Unsupported scroll-child shapes keep normal native rendering.
The adapter depends on Pi 1.5's private layout fields; shape guards are a
fallback, not a promise of compatibility with every future release.

A synthetic 500-message comparison used Pi's real fullscreen renderer and
message components, a static Pair-like overlay and a no-output terminal. Across
20 warmed frames, the native document rendered 20 times with the gate disabled
and zero times with it enabled. Median frame time was **0.66 ms versus 0.21 ms**.
Manual checks also observed preserved scroll/follow state through a hidden
resize, current content on return, and normal rendering for a capturing dialog
and after disposal. This isolates the gate's benefit; it is not a live terminal
measurement or a benchmark of Pair's full conversation/storage path. Native
component preparation and invalidation still run, and transcript memory is not
reclaimed.

## Windowed Work conversation

`src/view/conversation-window.ts` keeps exact message heights and stable IDs.
First layout, changed content and width changes measure affected messages;
ordinary scroll frames reuse those heights and assemble only viewport rows.
Messages intersecting one viewport on either side are warmed. A message/row
anchor preserves reading position after reflow; follow-end remains separate.
This is rendering virtualization, not lazy loading from disk: source history and
all message navigation rectangles remain available.

Paint retention is an LRU of at most 48 blocks and 8,000 rows, except that one
oversized block can remain on its own. Width/content changes invalidate geometry;
theme changes invalidate paint. Native selection gets a full, clean copy source
on first use, cached across subsequent drag frames until its content or width
changes. No offscreen text is omitted. First measurement, resize and first copy
can therefore still cost time proportional to the conversation.

`src/view/paint.ts` also caches exact ANSI text/width fitting, avoiding repeated
width scans of reused rows in the lane, cursor and outer frame. Its independent
LRU is capped at 512 entries and 1,048,576 retained UTF-16 code units, excluding
individual entries over 65,536 units. Neither cache supplies execution authority.
Plan/Learning/card conversations retain their existing layout path.

A synthetic full-frame comparison used the real Pair fixture with a no-output
terminal, 500 alternating messages, 24 Markdown paragraphs per message and a
32-row screen. Twenty samples per warm case gave:

| Measurement | Before | After |
| --- | ---: | ---: |
| First frame (one sample) | 1,553 ms | 1,244 ms |
| Warm frame, median / p95 | 33.22 / 43.79 ms | 17.14 / 23.21 ms |
| Wheel event plus frame, median / p95 | 49.40 / 69.34 ms | 34.10 / 53.05 ms |

Windowing alone barely changed total frame time. An in-memory CPU profile showed
repeated ANSI fitting and workspace parsing dominating the remaining cost; the
fitting cache produced most of this measured improvement. That slice did not
change workspace parsing or history projection. These are synthetic fixture timings, not live
Emacs input-to-screen latency or a guarantee of constant-time scrolling.

## Redundant terminal background commands

Further reports distinguished slow conversation navigation from fast Changes
navigation, both in Emacs and a standalone terminal. `fillBackground` in
`src/view/paint.ts` emitted the same background SGR command before every character
of a solid surface. Conversation message bodies fill entire rows. Pi 1.5's native
terminal writer sends each changed row in full, including those redundant
commands; the earlier fixture frame measurements did not include that writer.

The painter now emits a background command only when the requested colour changes
or an explicit child background/reset requires restoration. Solid colours are
encoded once per surface call. Nested selection/diff backgrounds, gradients,
foreground styles, links and cursor markers retain their existing handling.
An 80-column plain surface shrank from 1,365 bytes / 81 SGR commands to 101 bytes /
2 commands, without changing its text or intended colours.

A separate diagnostic passed real fixture rows through Pi's `TuiAltScreen` writer
into an in-memory output counter: 120 eight-paragraph messages, 20 reported file
rows, a 110×55 screen and 20 alternating Up/Down keys per pane. Medians were:

| Measurement | Before | After |
| --- | ---: | ---: |
| Conversation key plus writer | 42.58 ms | 12.53 ms |
| Conversation output bytes per key | 57,885 | 9,094 |
| Conversation SGR commands per key | 3,530 | 489 |
| Changes key plus writer | 7.13 ms | 6.60 ms |
| Changes output bytes per key | 5,950 | 974 |

This isolates a concrete output amplification problem: approximately 84% fewer
conversation bytes and 86% fewer colour/style commands in this fixture. It does
not measure physical terminal painting or prove that all live lag is resolved.
The reported Emacs CPU spike alone does not establish a memory problem or an
Emacs-specific cause. No editor, package-policy or history-loading changes were
needed for this correction.

## Repeated workspace parsing on input

The user subsequently reported Pi's Node CPU rising during scrolling and typing,
then taking time to settle after input stopped. A three-second sample of the real
Pi process showed substantial JSON parsing, serialization and garbage collection.
Its native stacks did not resolve all JavaScript callers, and the capture was not
synchronized to a particular scrolling gesture; it is not a complete attribution
of the live lag.

An instrumented Pair fixture reproduced an input-path amplification: with a
3,260,060-byte workspace, one wheel event plus repaint performed 14 full
workspace inspections/parses, and an arrow event performed 15. Drawing was scoped,
but navigation and deferred focus callbacks also read outside that scope. The
native dock could be measured more than once per frame. While composing, the
underlay cache additionally serialized the entire workspace just to compare it.

The scrollbar contributes redraw callbacks, but disabling its activity still left
10 full inspections per wheel event and did not remove the typing cost. Its
single resettable auto-hide timer is not an endless redraw loop.

The correction has three boundaries:

- `WorkspaceStore.inspect({ presentation: true })` reuses one deeply frozen
  workspace only while the opened regular file's device, inode, size and
  nanosecond modification/change times match. Directory, no-follow and file
  identity checks remain in place. Changed versions are read and validated;
  absent or invalid state is not replaced with a stale cached value.
- `painting()` shares that display snapshot through a synchronous input, mouse
  or render pass. Deferred focus work starts its own pass. The typing underlay
  compares snapshot identity instead of serializing all history and diffs.
- Default `inspect()` remains fresh. Runtime capture/validation, source-effect
  admission, queued mutations and publication checks do not use the presentation
  cache. No permission or write authority comes from a cached display.

A before/after diagnostic used 120 eight-paragraph messages, 24 synthetic saved
comparisons, a 110×55 viewport and ten warmed samples per case:

| Median measurement | Before | After |
| --- | ---: | ---: |
| Wheel event plus frame | 52.09 ms | 5.49 ms |
| Arrow event plus frame | 57.45 ms | 7.85 ms |
| Native draft-change frame | 13.69 ms | 0.89 ms |
| Full workspace parses per unchanged wheel/arrow frame | 14–15 | 0 |

After the change, each cycle still checked file metadata; it did not read/parse
unchanged snapshot payloads. A spot check observed a new display after a saved
change, deep freezing of cached history, and independent mutable default reads.
These timings include Pair input/layout and the fixture's native dock, not a
physical terminal writer. The typing case updates the native draft before
rendering rather than replaying a real keyboard. No tests were added or changed;
these measurements do not substitute for confirming responsiveness after reload.

## Remaining performance work

1. Measure a complete live TUI frame and input-to-paint latency, separating native
   layout, Pair rendering, storage parsing and terminal output. Pair-only render
   timings cannot establish the hidden transcript's contribution.
2. Verify the covered-transcript gate during real navigation and π switching,
   including supported Pi upgrades; the synthetic comparison above is not a
   diagnosis of the user's remaining lag.
3. Virtualize the remaining Changes file rows and non-Work conversation layouts;
   reduce initial measurement/first-copy costs without breaking exact selection
   coordinates.
4. Separate small handback metadata from large snapshot payloads. Load the
   selected handback on demand with a bounded cache. Merely delaying ledger
   construction cannot avoid parsing snapshots on changed workspace versions
   while they remain embedded in the same JSON. Keep fresh validation for writes
   and continuation decisions; the presentation cache must never grant execution
   authority.

## Owning the display through the SDK or RPC

A separate Pair frontend could use Pi's engine without constructing Pi's
`InteractiveMode`. That removes the hidden native transcript from the render
path altogether. It is not an engine fork. It does not, by itself, fix Pair's
unvirtualized lists, workspace parsing, or long model-context processing.

The installed `docs/sdk.md` and SDK examples confirm that `createAgentSession`
provides sessions, models, tools, streaming, queues, retries, compaction and
resource discovery independently of the interactive CLI. The public
`AgentSession.bindExtensions` accepts a host-supplied `uiContext` and `mode`.
A Pair-owned TUI could therefore implement the extension UI contract itself,
instead of drawing over Pi's existing screen.

### The prompt is reusable, but not a complete application

Pi publicly exports `CustomEditor`; pi-tui exports `Editor` and autocomplete
building blocks. Pair already uses `CustomEditor` in `src/view/prompt.ts`.
There is no need to rewrite multiline editing, cursor movement and text paste
from scratch. However, `InteractiveMode` currently supplies completion data,
app-action handlers, clipboard/image handling, session-history population,
status indicators and submission routing. A standalone host must reconnect
those pieces, and implement the built-in command/dialog flows it promises.
The SDK handles extension commands and template expansion, not the entire CLI
interface. Reusing an editor widget is not full prompt-feature parity.

### Updates and packages are separate choices

| Approach | Who selects the engine version? | Main compatibility cost |
|---|---|---|
| Current Pair extension | The user's installed Pi host | Private layout assumptions can break when the host updates. A declared peer version does not prevent a user updating Pi. |
| Standalone SDK frontend | Normally Pair's runtime dependency and lockfile | Pair validates and releases engine upgrades; updating global Pi alone does not update this embedded runtime. |
| Standalone RPC frontend | Can launch the user's installed `pi --mode rpc` | Independent engine updates remain possible, but need protocol/version compatibility checks and have a narrower extension UI contract. |

Pi packages do not inherently disappear in an SDK app. Keeping the normal
`DefaultResourceLoader`, settings, agent directory and working directory can
retain installed extensions, skills, templates and themes, including packages
installed with `pi install`. Preserve project trust and normal resource
selection. An SDK host must explicitly include CLI built-ins such as MCP,
codemode and tool search when it wants those features, and bind extensions.

Installation/discovery is not the same as UI compatibility. SDK-hosted custom
components, shortcuts, editor replacements and other UI hooks require Pair to
implement the corresponding UI contract; packages reaching into Pi's private
layout cannot be assumed compatible. Under RPC, `custom()` is unavailable and
terminal-input hooks, custom editors, autocomplete-provider hooks and several
other UI calls are no-ops. Ordinary tools and supported dialogs can still work.
See the installed `docs/packages.md`, `docs/cli-integration.md` and
`docs/rpc-extension-ui.md` for these boundaries.

An SDK app should be a deliberate standalone host, not an extra copy of Pi
bundled inside the existing extension. Pi's package guidance warns against
bundling host-provided libraries into extensions because it can duplicate
classes, registries and initialization.

### Alternatives considered, not the chosen direction

The user chose to retain the current Pi extension. The earlier SDK/RPC
assessment remains here for reference: an SDK host offers display ownership and
Pair-controlled engine upgrades; RPC can use the independently upgraded Pi
executable but has narrower UI-extension support. Neither promises compatibility
with every future Pi/package, and neither is part of this performance slice.

A π button could show a full transcript on demand in the owned frontend;
retaining the session data does not require keeping a second renderer running.
That would be a frontend transcript view, not automatically the complete native
Pi CLI interface. Any future migration investigation would need to inventory
prompt features and installed packages' UI requirements before choosing a
transport.

The original investigation was documentation-only. The covered-transcript gate
is now implemented separately; no tests were added or changed. No live Emacs
profiler or live heap capture was taken, so no complete remaining-lag fix is
claimed.
