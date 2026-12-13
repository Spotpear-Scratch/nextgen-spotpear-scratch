# Release checklist

What a release pull request ticks before the tag `vX.Y.Z` is pushed (docs/design-repo-migration.md decisions 10
and 11). The release workflow reruns every automatic check and publishes nothing if one fails; this list is what
only hardware and a person can check.

## Firmware (when an image changed)

1. `make build-<BOARD>` from a commit on `main`, `make stage-<BOARD>`, then `make release-<BOARD> DRY_RUN=1`.
2. Flash the staged image from the editor's connect dialog onto each board; the dialog shows the new version.
3. `make release-<BOARD>`: the release `fw-<board>-<api>-<version>` exists, with SHA256SUMS and the licences.
4. Commit the manifests (`firmware.version`, `images`, `release`) in the release pull request.

## Each board on the cable (C3 MiniTV, 1.28 BOX, 1.43 AMOLED)

- [ ] Connect: the dialog names the board and its firmware; a board on older firmware is offered the update and
      the update works.
- [ ] The demos of `openblocks/packages/spotpear-boards/boards/<id>/demos/` run as their README says.
- [ ] A program with a timer, a button hat and a custom block uploads and runs.
- [ ] Files on device: the list shows `assets` once; upload and delete a file.

## Projects

- [ ] A project saved by the previous release opens, upgrades and runs.
- [ ] The 2025 fixtures still open (`scratch-gui/test/fixtures/legacy-2025`, covered by Playwright).

## After the tag

- [ ] The test site and the root site serve the new version (About box).
- [ ] The guide in the wiki shows the new pages.
