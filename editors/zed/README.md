# Pair in Zed

There is **no implemented Zed companion** and no Zed live-acceptance result.
Pi in an ordinary Zed terminal can use Pair's terminal UI, with the same
limitations as any terminal without a configured editor bridge: source reads
see saved files, unsaved buffers are invisible, and editor highlights/focus/
read-only previews are unavailable. Textual source locations are not proof
that an editor action succeeded.

Install the backend and explicitly start/stop it using the
[root instructions](../../README.md). Ordinary `pi` leaves Pair off;
`pi --pair` or `/pair:start` opts in, and `/pair:stop` stops Pair.

A future companion would need the authenticated, launch-owned
[source/diff bridge](../../protocol/README.md). Process-ancestry discovery,
credential lockfiles, editor note stores and diagnostic-note/reply frontends
are not the current contract. No implementation or support promise is made here.
