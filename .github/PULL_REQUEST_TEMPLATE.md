## What and why

<!-- What does this change, and why? Link the issue or the design document (docs/design-*.md). -->

## How it was checked

<!-- The suites you ran (README.md, "Verification"); for a UI change, the mock-up and a screenshot. -->

- [ ] Tests added or updated, and green locally
- [ ] A change to saved blocks comes with an upgrade step (`blocksVersion` + `upgrades.json`)
- [ ] Scratch's own files only gained one-line `OpenBlock / SpotPear` calls
- [ ] Docs updated (README, design document, the guide in `docs/guide/`)

## Release pull requests only: on hardware

<!-- Tick what was done on real boards before the tag (docs/release-checklist.md). -->

- [ ] Each board connects, reports its version, and flashes from the dialog
- [ ] The demo projects of each board run (`boards/<id>/demos/README.md`)
- [ ] A project saved by the previous release opens and runs
