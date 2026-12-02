# Bundled Emacs diff dependencies

These unmodified upstream sources are shipped with pi-pair so Emacs/Doom users
can open refined two-file reviews without installing additional Lisp packages
or downloading anything at runtime.

| Files | Upstream | Pinned commit | Version |
| --- | --- | --- | --- |
| `vdiff.el` | https://github.com/justbur/emacs-vdiff | `170e968c6a46a572b30c52c1b038232d418734cc` | 0.2.4 |
| `hydra.el`, `lv.el` | https://github.com/abo-abo/hydra | `59a2a45a35027948476d1d7751b0f0215b1e61aa` | Hydra 0.15.0 (includes lv) |

All are GPL-3.0-or-later; copyright notices are retained in each source.
`VDIFF-LICENSE` and `HYDRA-LICENSE` contain the respective upstream license files.
Hydra and lv are vdiff's transitive dependencies. Built-in Emacs libraries are
not duplicated here.

Keep this directory beside `pi-review.el` when installing from a checkout,
npm package, or straight.el recipe. Pair checks beside both the loaded library
and its resolved source file, so straight.el builds containing only Lisp symlinks
can use the checkout's bundle too. Features already loaded by your Emacs
configuration are left alone. No global vdiff settings or package-manager
configuration are changed. The adapter in `pi-review.el` expands compact
unified-diff hunk headers before vdiff parses them (the pinned upstream parser
requires explicit line counts). Its preview-local scroll hooks use vdiff's line
maps without the upstream selected-window/command guards, so scrolling a pane
while Pi has focus also updates its partner, including pixel-only redisplay.
These upstream files remain unmodified.
