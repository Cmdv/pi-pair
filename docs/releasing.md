# Release preparation

No registry or GitHub release is published automatically. The backend and editor
companions are separate installations; match their versions. The current backend
package name is `pi-pair`, which is already used by another npm package. Do not
publish it under that name. The intended `@cmdv/pi-pair` name depends on access
to that npm scope; confirm ownership and update the package name and lockfile,
installation paths and documentation before publishing.

## Checks and artifacts

The **Checks and release artifacts** GitHub Actions workflow runs on branches,
pull requests, `v*` tags and manual dispatch. It uses Node 22.19.0, runs the
backend TypeScript check and full test suite, and checks the VS Code companion.
Only after those checks pass does it build an npm tarball and VSIX, inspect their
contents, smoke-test the installed backend with Pi 1.5.0, exercise its Bash WASM
parser and start the installed Neovim bridge. The two files are uploaded as a
GitHub Actions artifact, retained for 14 days. Backend, VS Code and Emacs versions
must match; a tag must match them too, for example `v0.1.0`.
This does not create a GitHub Release or publish to npm or the Marketplace.

The checkout must contain all source files required by checks and packaging,
including `plugin/pi-pair.lua` and `test/scripts/gallery/`. Untracked local files are
not included by GitHub Actions. Do not bypass failing checks to make a release:
the full test suite was not green during release preparation. Review failures
against the current behavior and retain coverage of current safety guarantees.

For local checks and artifact commands see [Development checks](../README.md#development-checks).
The automated install smoke checks loading and bridge startup; it does not test a
live model, editor UI, permission flow or upgrading an existing installation.
Review the resulting artifacts and perform those walkthroughs separately before
distribution. The runtime Pi target is 1.5.0; running with other Pi versions is
not a compatibility guarantee.

## Accounts and distribution

- **npm / Pi package:** recover or choose an account and scope, then configure
  publication and trusted-publisher permissions separately. The backend has the
  `pi-package` keyword; publishing it does not guarantee catalog listing.
- **VS Code:** confirm control of the `cmdv` Marketplace publisher and configure
  its publishing credentials or trusted publishing before publishing the VSIX.
  The current VSIX is a local preview, not a Marketplace release.
- **Neovim:** the plugin manager can install this repository at a chosen tag;
  push the complete plugin and backend source first. Install the Pi backend
  separately.
- **Emacs:** the included Lisp libraries can be loaded directly or installed
  with the straight.el recipe in the [Emacs guide](../editors/emacs/README.md).
  A MELPA submission, review and acceptance are separate work; publishing the
  backend does not publish an Emacs package.

Use a matching version in the backend, VS Code manifest and Emacs package header;
review release notes, licenses, supported platforms and compatibility before
creating a release. Keep credentials out of the repository and Actions logs.
