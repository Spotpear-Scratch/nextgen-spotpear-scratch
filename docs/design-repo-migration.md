# Design: publishing the new editor and retiring the 2025 repositories (2026-12-09 to 2026-12-13)

The user asked how the old `Spotpear-Scratch` GitHub organisation should be updated to this tree.
The decisions below were taken in discussion, one question at a time (amendable). The order of work
is at the end, with the TODO rows (section F of `TODO.md`) that close each step.

## Where things stood (2026-12-09)

The old organisation, last pushed in October 2025:

| Repo | What it is |
|---|---|
| `development-top` | Umbrella Makefile with the others as git submodules; `make deploy` built `openblock-gui` on a dev box and pushed it to `gh-pages` |
| `openblock-gui`, `-vm`, `-blocks`, `-l10n` | Forks of `openblockcc` (MIT / MIT / Apache-2.0 / BSD-3-Clause); the work on `spotpear` (`webserial` for the VM) |
| `board_firmware` | lv_micropython overlay for the C3 MiniTV only |
| `micropython` | Fork of MicroPython (`esp32softtimer` and release branches); unused by this tree |
| `TestMicroPython` | A `blocks.py` test harness |
| `spotpear-scratch.github.io` | The live site on `gh-pages` (built 2025-09-30, firmware inlined in a 28 MB `lib.min.js`), README on `main`, the user guide in its **wiki** (C3 only) |
| `.github` | The organisation's public profile page; one open Copilot branch |

This tree replaces all of it: one repository, the editor rebuilt on Scratch's `scratch-editor` 15, three
ESP32 boards, device-link, the BLE bridge and the board firmware.

## Decisions

1. **One repository.** The tree stays a single repository (no split into per-package repos, no
   submodules): `Spotpear-Scratch/nextgen-spotpear-scratch`, public. The editor is AGPL-3.0-only (from
   `scratch-editor`); every other directory keeps its own licence.
2. **A fresh public history.** The repository starts with **one commit**, dated the day it is published.
   Its message is a detailed history of the work so far: what was built, why, the problems met and how
   they were solved, written so a later maintainer (or an AI assistant) can use it. The same text is kept
   as `docs/HISTORY.md`. It records that `openblocks/` started from `scratchfoundation/scratch-editor`
   `develop` at `d4eb487`. The commit carries the author's existing commit identity. The full private
   history is kept, unchanged, in the private development repository.
3. **What stays out of the public tree.** The session handoffs (`docs/HANDOFF-*`) and the next-session
   prompt stay private: a small private notes repository is cloned into `docs/private/`, which the public
   repository ignores. Local machine paths are removed, references to handoffs in the public docs are
   rewritten (the essentials folded into the design docs), and the tree is scanned for secrets before the
   first push.
4. **Firmware images are not kept in git.** GitHub Releases in the nextgen repository are the permanent
   store: one release per board image, tagged `fw-<board-id>-<api>-<commit10>` (for example
   `fw-spotpear-s3-lcd-128-box-1.9.0-93cabc4b66`), with the image files, their sha256 sums and the licences
   of what they contain (MicroPython, LVGL, ESP-IDF). Releases do not count towards the repository size.
5. **Images are built on the maintainer's PC for now.** A `make release-<BOARD>` target uploads a built
   image as a release with `gh`. Building in GitHub Actions (ESP-IDF in a container, reproducible) comes
   later.
6. **The site is deployed through GitHub Actions, not a `gh-pages` branch**, so nothing accumulates in
   git. The editor stays at the root URL `https://spotpear-scratch.github.io/`, which GitHub serves only
   from the repository named `spotpear-scratch.github.io`; that repository becomes a deploy target only.
   A release in the nextgen repository signals it (a `repository_dispatch` with a token); its workflow
   fetches the built site and a **window of firmware images, the current one plus the 5 previous ones per
   board**, from the releases, places them under `/firmware/<board>/<version>/`, and deploys the whole site.
   The reason the images are copied onto the site: a browser page cannot read a GitHub release download
   (checked 2026-12-13: the `github.com/…/releases/download/…` redirect and the storage server it leads to
   carry no `Access-Control-Allow-Origin` header; the API's asset URL redirects to the same server and is
   limited to 60 requests an hour per IP, which a classroom behind one router would exceed). Each manifest
   names the site path the editor fetches and the release the file came from.
7. **The flash dialog never depends on one route.** When an image is missing from the site (an old tab, a
   board added from a URL that names an old version), the dialog offers a file chooser and a link to that
   version's release page; every image is checked against its sha256 whatever its source.
8. **Test site.** Every push to `main` deploys the nextgen repository's own Pages, served at
   `https://spotpear-scratch.github.io/nextgen-spotpear-scratch/`; the root changes only on a release. The
   editor build works from a sub-path.
9. **Versions.** The editor is versioned `vX.Y.Z` from **v2.0.0** (the 2025 site being, in effect,
   version 1), with release notes; firmware tags as in decision 4.
10. **Changes go through pull requests**, for the maintainers too: a branch, the CI run, then a merge. The
    only merge method allowed is **"merge commit"**, because squash and rebase merges create new commits
    and a firmware image's label (its commit hash) would then point at a commit that is not on `main`.
    Force-pushes and deletion of `main` and of release tags are blocked. Contributors sign nothing (no CLA,
    no sign-off line); contributions are accepted under the project's licences.
11. **Our own repository automation.** Scratch's `openblocks/.github/` (npm publishing, a CLA bot, Scratch's
    CODEOWNERS, contributor guide and templates) is deleted. The root `.github/` holds our workflows (CI on
    pushes and pull requests, the test-site deploy, the release, the signal to the site repository) and our
    own CONTRIBUTING, pull-request and issue templates and code of conduct. A release workflow reruns the
    full test suite and refuses to publish anything if it fails; checks that need hardware are a release
    checklist in the release pull request.
12. **Branding.** The Scratch name, logo and characters may not promote a derived product
    (`openblocks/TRADEMARK`); the Spotpear company allows its name but not its logo. So:
    - the product is **SpotPear Blocks**, described as "based on Scratch", with "not affiliated with the
      Scratch Foundation" and "not affiliated with Spotpear" in the About box;
    - the menu bar shows the **pear in a round white badge**; everywhere else (favicon, guide, the
      organisation's avatar, docs) the plain **smiley pear**;
    - the default sprite of a new project is the **two-costume pear** (`pear-a`, `pear-b`: the second
      squashed, blinking and laughing, so "next costume" bounces) instead of the Scratch Cat;
    - the browser tab title is "SpotPear Blocks";
    - the About box shows the editor version, a **Source** link (the AGPL's offer of source) and the
      release notes.
    The mock-ups the user approved: https://claude.ai/artifact/FtAjYLwMhN153kTmu53iii. The organisation
    and repository names keep "Scratch". The sprite, backdrop and sound libraries still load from
    Scratch's asset servers (`assets.scratch.mit.edu`), as other Scratch-based editors do; recorded as a
    dependency.
    Second round of mock-ups (https://claude.ai/artifact/Ljjycd9VddBfTG6DzFbnuD), all approved by the user on
    2026-12-13 ("Flash fallback yes, About yes, browser yes, sprite icon with the pear and plus"):
    - **flash fallback** (decision 7): when an image cannot be downloaded or does not match the manifest, the
      dialog says the board was not touched and offers *Try again*, the image's GitHub release
      (`firmware.release`) and *Choose the files…*; the chosen files are checked (name, size, sha256) and listed
      with ✓ / ✗ before *Flash* arms, and device-link checks them again while flashing;
    - **About box**: *Settings → About SpotPear Blocks*: the pear, the version (`lib/spotpear-version.json`, which
      the release workflow compares with the tag), each board's software, the Source / release notes / guide /
      report-a-problem links and the two "not affiliated" lines;
    - **a browser that cannot reach boards** (TODO 24: no Web Serial, WebUSB or Web Bluetooth, i.e. Firefox and
      Safari): the connect dialog says so with *Copy the editor's address* and *Keep working without a board*; the
      hardware header shows "Upload needs Chrome, Edge or Opera" and its buttons say the same;
    - **"Choose a Sprite" icon**: option B, a white pear with a plus, replacing Scratch's cat face (also on the
      extension and pack library buttons that reused it).
    Third, 2026-12-13, after the test site came up: Scratch's placeholders for its online community are **hidden**
    (the user: "Yes hide the buttons, make a note of this"): *Share*, *See Project Page*, the *My Stuff* icon and the
    account menu that read "scratch-cat". SpotPear Blocks has no online community; they led to Scratch's. Both pages
    the site serves set `showComingSoon` to false (`playground/render-gui.jsx`, `render-gui-standalone.jsx`, one
    marked line each); Playwright `no-community-placeholders.spec.js` checks both pages.
13. **The user guide.** Its source is `docs/guide/` in the nextgen repository, starting from the 2025 wiki
    and rewritten for the three boards. Each release publishes it into the **existing wiki** of
    `spotpear-scratch.github.io`, so every link to the guide keeps working. Web editing of the wiki is
    restricted to collaborators (the next publish would overwrite it); every page carries an "Edit this
    page" link to the file in `docs/guide/`, which opens a pull request. CI checks the guide's links and
    that every block it names exists in a board manifest; screenshots are regenerated with Playwright at
    each release.
14. **The 2025 repositories are backed up, then deleted.** Every old repository (all branches and tags,
    `gh-pages` and the wiki included) is fetched into one private repository,
    `Spotpear-Scratch/spotpear-scratch-legacy`, each under its own prefix (`gui/spotpear`,
    `vm/webserial`, `site/gh-pages`, `wiki/master`, …), about 600 MB, pushed in batches. Issues and pull
    requests are exported as JSON into it. Every ref is compared with the original before anything is
    deleted. The old repositories are deleted **after the new site is live**, each one confirmed by the
    user. `spotpear-scratch.github.io` stays as the deploy target (its old content in the backup) and
    `.github` stays as the profile, rewritten. No copy of the old site is kept online. (Forks cannot be
    made private on GitHub, and renaming a repository only redirects the old name, which is why the
    backup-and-delete route was chosen.)
15. **The BLE bridge** ships in the repository, marked experimental and reachable only with
    `?transport=ble`, until its hardware acceptance (TODO rows 1–5) is done.
16. **micro:bit V1 and V2**, after the switch, with its own design document: one board entry; a universal
    hex combining MicroPython v1.1.1 (V1) and v2.1.2 (V2), both MIT, mirrored into our releases (the two
    official files unchanged next to it, release `fw-bbc-microbit-<V1 version>_<V2 version>`,
    `design-microbit.md` decisions 15–23); flashing over WebUSB with a download-and-drag fallback; V1 or V2 told apart by `os.uname()` at connect; the
    V2-only blocks (microphone, built-in speaker, logo touch) marked with the capability badges.
17. **Version 2.0.0 supports all three ESP32 boards fully** (no "beta" labels), so the switch waits for the
    bench checks of the 1.28 BOX and the 1.43 AMOLED.

## What must pass before the switch

- The C3 MiniTV: the connect and flash flow on hardware (TODO 79), and **a MiniTV still running the 2025
  firmware** is recognised and offered a reflash that works (the 2025 image is taken from the old site).
- **Projects saved by the 2025 editor open** in the new one (example projects captured from the old site
  while it is online).
- The 1.28 BOX bench (TODO 20, 84, 86, 87 and the session-15 order) and the 1.43 AMOLED (TODO 11–18).
- TODO 24 (a clear message on browsers without Web Serial), 25 (unselecting the board returns to normal
  Scratch), 35 (the golden-fixture harness reads committed inputs, so CI can run it).
- The branding of decision 12, the guide of decision 13, the About box.
- A green release run, and the release checklist ticked in the release pull request.

## Order of work

**Phase 1, in the private repository (no hardware needed).**
1. The legacy backup (decision 14): create the private repository, fetch every ref, export issues, verify.
2. Capture from the old site: example projects saved by the 2025 editor (driven through the debug
   Chrome), and the 2025 C3 image.
3. Firmware out of git (decisions 4–7): the release script, manifests with site paths and release
   sources, the editor's fetch with sha256 check and the file-chooser fallback, the dev server serving
   locally built images.
4. The workflows (decisions 8, 10, 11), ready to run once the repository is public.
5. Branding (decision 12).
6. Scratch's `.github/` replaced; contributor documents.
7. The guide (decision 13).
8. The public tree (decisions 2–3): the notes repository, path and reference clean-up, the secrets scan,
   `docs/HISTORY.md`.
9. The gate items that need no hardware: TODO 24, 25, 35, the old-project test.

**Phase 2, publication.** Create `nextgen-spotpear-scratch` (confirmed by the user), push the single
commit, set the branch rules and the merge method, build the images at that commit, publish the first
firmware releases, bring the test site up. The working copy becomes a fresh clone of the public
repository, with the private notes in `docs/private/`.

**Phase 3, the bench, on the test site.** The 2025-firmware MiniTV test and the connect flow; the BOX
bench; the AMOLED. Fixes go in through pull requests, new images through releases.

**Phase 4, the switch.** Release v2.0.0. In `spotpear-scratch.github.io`: Pages switched to "GitHub
Actions", the deploy workflow added, the old `gh-pages` branch removed (it is in the backup). The guide
published into the wiki; the organisation profile rewritten. Then the old repositories deleted, one
confirmation each (`gh auth refresh -s delete_repo` first).

**Phase 5.** micro:bit V1 and V2 (decision 16).

## What the user sets up

- `gh` logged in with admin rights on the organisation (done 2026-12-13).
- At phase 4: a token for the release signal, stored as a secret in the nextgen repository (instructions
  given at that step), and the Pages setting of `spotpear-scratch.github.io`.
- Before the deletions: the `delete_repo` permission for `gh`.
