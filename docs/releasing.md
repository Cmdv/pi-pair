# Release preparation

Install the backend with `pi install npm:@cmdv/pi-pair`. The unscoped `pi-pair`
is unrelated. Install the matching Emacs or Neovim companion from GitHub or
VS Code companion from the Marketplace.

Pushing a `v*` tag starts `.github/workflows/publish.yml`: shared checks and
artifact inspection → npm → Marketplace → GitHub Release with release notes
and the backend archive. Branch and pull-request builds never publish.

## Repository protections

Active GitHub rulesets protect `main`: changes must come through a PR, and
force pushes and deletion are blocked, including for Cmdv. PRs with passing
GitHub Actions `checks` can merge normally, without selecting a bypass checkbox.
Cmdv retains an explicit PR-only CI bypass if needed; it does not permit direct
pushes to `main`. No second-person approval is required, so Cmdv can merge their
own PRs. Merge access follows repository write/admin permissions, currently held
only by Cmdv; there is no additional owner-only branch-update restriction.

All tags are restricted to Cmdv for creation, updates and deletion. Published
tags must never be moved. These rules are GitHub settings, not files applied by checkout.

`publish.yml` additionally requires both the original actor and the actor
requesting a rerun to be Cmdv, including on each publishing job. The automated
GitHub Release is still created by the workflow's restricted token after Cmdv
pushes the tag; no GitHub App bypass is granted for branch or tag writes.

Cmdv is the only repository collaborator with write/admin access. GitHub's
manual release permission follows write access: granting someone write/admin
access also grants manual release permissions, even with protected tags. Keep
contributors without repository write access if releases must remain exclusive
to Cmdv; they can still submit PRs from forks.

## First npm release

1. Follow [the release steps](#release-steps) for a **new** version. Check the
   [Marketplace policy](#vs-code-account-checklist) before tagging. Without npm
   trust the first npm job will fail after validation, before Marketplace upload.
2. Download `pi-pair-packages` from that tag run and extract it. Verify the
   version and contents. From the extracted directory, replacing `X.Y.Z`, run:

   ```sh
   npm login
   npm whoami  # must be cmdv
   npm publish ./cmdv-pi-pair-X.Y.Z.tgz --access public
   ```

3. Re-run failed jobs on the same tag. The npm job verifies the published
   SHA-512 integrity against the checked tarball before continuing. Never
   rebuild the archive locally for this step.
4. Shortly before the **next** tag, configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)
   in `@cmdv/pi-pair` package settings: GitHub Actions, owner `Cmdv`, repository
   `pi-pair`, workflow `publish.yml`, no environment, allow `npm publish`.
   A new configuration expires if unused for two days. No npm token is needed.

The `pi-package` keyword makes the public npm package eligible for the
[Pi gallery](https://pi.dev/packages). `pi.extensions` points to the packaged
`src/index.ts`; `pi.image` and `pi.video` are optional previews.

## Release steps

Choose a new version and update all of:

- `package.json` and `package-lock.json` (including their root package entries).
- `editors/vscode/package.json` and `editors/vscode/package-lock.json`.
- The `;; Version:` header in `editors/emacs/pi-pair-terminal.el`.

In the same PR, add `docs/releases/vX.Y.Z.md`. This file becomes the GitHub
Release body: lead with what users can now do, list notable fixes, and link to
the tagged README for setup. Mention compatibility only if it changed. The tag
workflow checks that the file is present and nonempty before publishing.

Merge the release PR to `main`, wait for checks on that exact commit, then
create and push a **new** `vX.Y.Z` tag on it. Do not move a published tag or try
to overwrite an existing Marketplace version.

### Retrying a failed release

Fix publisher-policy/account configuration outside the repository if needed,
then use Actions' **Re-run failed jobs** on the original tag run. Do not move the
tag as a retry mechanism. `vsce --skip-duplicate` permits retrying the **same
unchanged tag/commit** if the Marketplace upload already succeeded but a later
step failed; it cannot replace a published version. The GitHub Release job also
handles a retry without creating a second release. If the 14-day build artifact
has expired, rerun all jobs for that same commit.

If a source/workflow correction is needed after publication, use a new version
and tag. Publication is not atomic: npm may already be live when a later job
fails. The npm job accepts an existing version only if its integrity matches.

## Checks and artifacts

The **CI** workflow (`.github/workflows/ci.yml`) runs on pushes to `main`,
pull requests and manual dispatch. Feature-branch pushes do not start a second
run alongside their PR. It is also a reusable workflow called by `publish.yml`
for tag releases, so there is only one tag pipeline. Node **22.19.0** is used
throughout checks, packaging and publication. The npm job installs npm 11.17.0
for OIDC support.

PRs, `main` pushes and manual dispatch run backend/VS Code TypeScript checks
and separately labelled test sections. Up to eight section jobs run concurrently
on separate GitHub-hosted runners; each uses two test-file workers. Local test
sections still run sequentially. The existing **checks** gate requires every
section and both type checks to pass. See [running tests](testing.md) for local
section commands. These events do not build or upload release artifacts.

Only `publish.yml` opts into `build_artifacts` for a `v*` tag release. After the
checks pass, it validates matching backend/VS Code/Emacs versions and a tag
equal to `v` plus that version. It builds an npm tarball and VSIX, inspects their
contents, smoke-tests the installed backend with the Pi version pinned in `package.json`, exercises the Bash
WASM parser and starts the installed Neovim bridge. Artifacts are uploaded as
`pi-pair-packages`, retained for **14 days**.

For a tag release, the Marketplace job downloads that run's checked VSIX and
uses pinned **vsce 4.1.1** with `--oidc --packagePath`; it does not rebuild or
change the version. Only npm and Marketplace jobs receive `id-token: write`. The following
GitHub Release job alone receives `contents: write`; it publishes the release notes from the tagged commit and
attaches the backend tarball. VS Code user
installation remains Marketplace-only. GitHub supplies source archives for the
backend and Emacs/Neovim recipes; they need no registry publication.

From the repository root, the corresponding local checks/builds are:

```sh
npm ci
npm run check
npm test
npm --prefix editors/vscode ci
npm --prefix editors/vscode run check
npm pack
npm --prefix editors/vscode run package
```

The VSIX is `editors/vscode/pi-pair-vscode-X.Y.Z.vsix`. Packaging is not
publishing and needs no publisher credentials. Prefer the checked tag-run
artifact over a rebuild from a dirty checkout.

The install smoke covers loading and bridge startup, not a live model, editor
UI, permission flow or upgrading an installation. The runtime target and pinned
development SDK/TUI are Pi **1.12.0**. Host-provided Pi packages have unrestricted
peer dependencies, following Pi's package guide; this avoids another bundled Pi
runtime, not a compatibility guarantee for other versions.

## Accounts and distribution

- **Pi backend:** `pi install npm:@cmdv/pi-pair@X.Y.Z` pins an npm release.
  The corresponding GitHub source is `git:github.com/Cmdv/pi-pair@vX.Y.Z`.
- **VS Code:** Marketplace only for users; the companion does not install Pi or
  the backend. See the [VS Code guide](../editors/vscode/README.md).
- **Neovim:** install this repository with a plugin manager, using the backend's
  release tag. See the [Neovim guide](../editors/neovim/README.md).
- **Emacs:** use the Doom/straight.el GitHub recipes, including `vendor/`, in the
  [Emacs guide](../editors/emacs/README.md). Pin the backend tag's commit with
  Doom's `:pin` or a straight.el lockfile. MELPA is optional, separate work.

Review licenses, supported platforms and compatibility before publishing.
Keep credentials out of source, chat and Actions logs.

### VS Code account checklist

1. Sign in to [Marketplace publisher management](https://marketplace.visualstudio.com/manage)
   with the Microsoft account that owns your publisher. Confirm the exact
   publisher ID matches `"publisher": "cmdv"` in the companion manifest, not just
   the display name. If it differs, reconcile the manifest and documented
   extension IDs before tagging. Publisher IDs cannot be changed after creation.
2. Under that publisher's **Trusted Publishing**, create this policy:

   | Field | Value |
   | --- | --- |
   | Policy name | `pi-pair-release` |
   | Provider | GitHub Actions |
   | Repository owner | `Cmdv` |
   | Repository | `pi-pair` — not the GitHub URL |
   | Workflow | `publish.yml` — filename only, not its path or display name |
   | Environment | Leave blank; the publishing job declares none |

3. Ensure GitHub Actions is enabled for `Cmdv/pi-pair`. Commit both workflow
   files to the release source before tagging. The jobs declare their required
   token permissions; no repository secrets are needed. Only the trusted
   repository's tag pipeline publishes; forks, branches and pull requests do not.
4. Push the release tag after checks pass. vsce can create the first extension
   as well as update it; a manual first upload is not required. Confirm the
   listing and `code --install-extension cmdv.pi-pair-vscode` work before
   announcing availability. OIDC failure does not fall back to a PAT.

**Manual recovery:** a maintainer can upload the checked VSIX through the
publisher's **New extension → Visual Studio Code** action (or update its existing
listing). This needs neither npm credentials nor a PAT, but is not the normal
automated release route.

**PAT alternative:** token-based CLI publication requires a free Azure DevOps
organization using the same Microsoft account, and a PAT for **All accessible
organizations** with **Marketplace → Manage** scope. Store it securely, never in
source/chat. The configured workflow uses OIDC instead and needs no such PAT.

Domain verification and the verified-publisher badge are optional. See Microsoft's
[publishing guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
and [vsce trusted-publishing documentation](https://github.com/microsoft/vscode-vsce#trusted-publishing).
