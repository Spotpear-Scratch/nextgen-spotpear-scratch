# Contributing to SpotPear Blocks

Thank you for helping. SpotPear Blocks is a block editor based on Scratch for SpotPear's ESP32 boards; this
repository holds the editor, the board definitions, the board firmware and the BLE bridge
(`README.md` has the map). It is not affiliated with the Scratch Foundation or with Spotpear.

## How changes come in

- **Every change is a pull request**, maintainers' too. CI (`.github/workflows/ci.yml`) runs every test suite;
  a pull request is merged only when it is green.
- **Merges are merge commits** (squash and rebase are switched off): a firmware image is labelled with the commit
  it was built from, and that commit has to stay on `main`.
- **No contributor agreement.** By opening a pull request you agree that your contribution is published under
  the licence of the directory it changes (the editor in `openblocks/` is AGPL-3.0-only; the other directories
  say theirs).
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat(gui): ...`,
  `fix(firmware): ...`, `docs: ...`).

## Before you open one

- Run the checks of the parts you changed: `README.md` ("Verification") lists them per directory.
- Work test-first where you can: every package has unit tests, the editor has Playwright specs, the firmware
  has a MicroPython test set that runs on the host with fakes.
- A change to a board's blocks that saved projects would notice (an argument moving between a field and an
  input, a renamed opcode, a changed menu value) needs an upgrade step: bump the board's `blocksVersion` and add
  a step to its `upgrades.json` (`openblocks/packages/spotpear-boards/README.md`, "Upgrading saved projects").
  Save a project at the old version into the fixtures first.
- Inside Scratch's own files (`openblocks/packages/scratch-*`), keep each change to a one-line call into our own
  files, marked `OpenBlock / SpotPear`, so the fork stays easy to compare with Scratch.
- UI changes start with a mock-up in the issue or the pull request, before the code.

## The user guide

The guide's source is `docs/guide/`; each release publishes it into the
[wiki](https://github.com/Spotpear-Scratch/spotpear-scratch.github.io/wiki). Edit the files here (every wiki page
links to its file), not the wiki itself: the next release would overwrite it.

## Reporting a problem

Open an issue with the board, the browser, what you did and what you saw; attach the project (`.sb3`) when it
helps. Security problems: use GitHub's private vulnerability report on this repository instead of an issue.
