# Release preparation

Pair ships without an npm publisher account: install the Pi backend, Emacs and
Neovim companions from GitHub, and install the VS Code companion from the
Marketplace. Backend and companions are separate installations; keep their
versions matched. Users need no manual checkout or local build.

Pushing a `v*` tag starts `.github/workflows/publish.yml`: shared checks and
artifact inspection → Marketplace publication through OIDC → GitHub Release
with release notes and the backend archive. Branch and pull-request builds never
publish. No workflow publishes to npm: the backend name `pi-pair` belongs to an
unrelated npm package. A future `@cmdv/pi-pair` publication needs separate npm
access and a package/lockfile rename; it is not needed here. Installing public
npm dependencies does not require npm publishing access.

## Repository protections

Active GitHub rulesets protect `main`: changes must come through a PR, and
force pushes and deletion are blocked, including for Cmdv. PRs with passing
GitHub Actions `checks` can merge normally, without selecting a bypass checkbox.
Cmdv retains an explicit PR-only CI bypass if needed; it does not permit direct
pushes to `main`. No second-person approval is required, so Cmdv can merge their
own PRs. Merge access follows repository write/admin permissions, currently held
only by Cmdv; there is no additional owner-only branch-update restriction.

All tags are restricted to Cmdv for creation, updates and deletion. That retains
the one-time pre-publication tag replacement below; published tags must still
never be moved. These rules are GitHub settings, not files applied by checkout.

`publish.yml` additionally requires both the original actor and the actor
requesting a rerun to be Cmdv, including on each publishing job. The automated
GitHub Release is still created by the workflow's restricted token after Cmdv
pushes the tag; no GitHub App bypass is granted for branch or tag writes.

Cmdv is the only repository collaborator with write/admin access. GitHub's
manual release permission follows write access: granting someone write/admin
access also grants manual release permissions, even with protected tags. Keep
contributors without repository write access if releases must remain exclusive
to Cmdv; they can still submit PRs from forks.

## Before the first public release

The first public version remains **0.1.0**. The old `v0.1.0` tag predates this
preview; its one-time replacement has been agreed while the project is still
unpublished. Do not use that old tag as the new release until the workflow below
has published it. Once public, tags and Marketplace versions must be immutable.

1. **Configure the Marketplace publisher and Trusted Publishing policy** using
   the [account checklist](#vs-code-account-checklist). The workflow filename must
   be `publish.yml`, with no environment. No npm token, `VSCE_PAT` or Azure DevOps
   PAT is needed.
2. **Commit the complete release source.** Include these workflows, manifests
   and lockfiles, plus all intended new source/test files, the Neovim plugin,
   bundled Emacs `vendor/` libraries/licenses and README images. Untracked files
   do not reach Actions or GitHub installs. Review staged and unstaged changes;
   do not commit unrelated work just to make the checkout clean.
3. **Push/merge to `main` and wait for that exact commit's checks.** Unversioned
   Pi installs and editor recipes follow the default branch. Tagging a dirty
   topic-branch `HEAD` does not include unsaved, untracked or uncommitted changes.
   Release validation also refuses a commit that is not already on `main`.
4. **Replace the old tag once**, using the guarded commands below. This is the
   release trigger: configure the publishing policy before pushing the tag.
5. Watch **Publish release** in Actions. It re-runs the checks, packages and
   inspects both artifacts, publishes the checked VSIX without rebuilding it,
   then creates the GitHub Release. A failed check prevents publication; a failed
   Marketplace upload prevents the GitHub Release. Marketplace validation and
   indexing can take a few minutes after upload.
6. **Verify the public installation paths** in a clean Pi profile/editor setup:
   tagged backend, Marketplace companion, and matching Emacs/Neovim recipes.
   Exercise launch, prompts, source highlights, diffs, permissions, unsaved-buffer
   handling and an upgrade. Record results; packaging smoke checks do not cover
   this live walkthrough.

### First release: v0.1.0

Only after the complete source is committed/merged and its branch checks pass,
run from a maintainer checkout:

```sh
git fetch origin main:refs/remotes/origin/main
# Review this commit and its successful Actions run before tagging it.
git show --stat origin/main
git tag --force v0.1.0 origin/main
git push --force-with-lease=refs/tags/v0.1.0:653c79e9e394102a9cd68a907ecff55dde774574 origin refs/tags/v0.1.0
```

The lease permits replacing only the old tag observed during preparation. If it
fails, inspect the remote tag before doing anything else; do not replace it with
an unrestricted force push. Do not delete the remote tag first. These commands
are the **one-time, pre-publication exception**, not the normal release cycle.
If anyone installed the obsolete tag already, they should remove that old Pi
package registration/cache and install the published tag afresh, rather than
expecting a pinned update to notice a moved tag.

### Subsequent releases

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
and tag. GitHub Release creation and Marketplace publication are separate
services, not an atomic transaction: an interrupted run can leave the extension
published while the GitHub Release is still pending.

## Checks and artifacts

The **CI** workflow (`.github/workflows/ci.yml`) runs on pushes to `main`,
pull requests and manual dispatch. Feature-branch pushes do not start a second
run alongside their PR. It is also a reusable workflow called by `publish.yml`
for tag releases, so there is only one tag pipeline. Node **22.19.0** is used
throughout checks, packaging and Marketplace publication.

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
change the version. Only that job receives `id-token: write`. The following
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
development SDK/TUI are Pi **1.8.0**. Host-provided Pi packages have unrestricted
peer dependencies, following Pi's package guide; this avoids another bundled Pi
runtime, not a compatibility guarantee for other versions.

## Accounts and distribution

- **Pi backend:** a public GitHub repository and pushed source/tag are enough:
  `pi install git:github.com/Cmdv/pi-pair@vX.Y.Z`. Use a published release tag.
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
