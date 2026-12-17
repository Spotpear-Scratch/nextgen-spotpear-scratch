#!/usr/bin/env python3
"""Publish a staged board image as a GitHub release (docs/design-repo-migration.md decisions 4-5).

The images are the ones `make stage-<BOARD>` put in boards/<id>/firmware/<version>/; the release is named by the
manifest's `firmware.release` (fw-<board id>-<api>-<version>). Every file is checked against the manifest's sha256
first; the release carries the images, firmware.json, SHA256SUMS and the licences of what the images contain.
Files the staging put next to the images travel with them: README.md (where the images came from) and
LICENSE-*.txt, and the manifest's `firmware.universal` file (the BBC micro:bit, tools/stage_microbit.py).
When firmware.json names a header bundle (`headers`: an ESP32 board's, `make headers-<BOARD>`), it goes too, checked
against its sha256. A release that exists already is never replaced (an image's URL must keep meaning one file).

With --alternative ID the release is that of the manifest's `firmware.alternatives` entry ID (the SpotPear micro:bit
firmware, tools/makecode-import/firmware/build.sh): its images, the firmware.json, README.md and LICENSE-*.txt of
its folder, and the header bundle firmware.json names (`headers`, the .tar.gz the editor compiles extension C++
against), each checked against its sha256.

    release.py --board-dir <boards/<id>> --repo <owner/name> [--alternative ID] [--license NAME=path ...] [--dry-run]
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys


def sha256(path: str) -> str:
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--board-dir", required=True, help="the board folder holding manifest.json")
    ap.add_argument("--repo", required=True, help="owner/name of the repository holding the releases")
    ap.add_argument("--license", action="append", default=[], metavar="NAME=PATH",
                    help="a licence to attach as LICENSE-<NAME>.txt (repeatable)")
    ap.add_argument("--work-dir", help="where SHA256SUMS and the licence copies are written (default: a folder "
                    "next to the images)")
    ap.add_argument("--git-dir", help="the repository the image was built from: the release's tag is put on the "
                    "commit its version names (gh would otherwise tag the default branch's tip)")
    ap.add_argument("--alternative", metavar="ID", help="publish the release of firmware.alternatives entry ID")
    ap.add_argument("--dry-run", action="store_true", help="check and print the gh command, publish nothing")
    a = ap.parse_args(argv)

    with open(os.path.join(a.board_dir, "manifest.json")) as f:
        manifest = json.load(f)
    fw = manifest.get("firmware") or {}
    alternative = None
    if a.alternative:
        alternative = next((alt for alt in fw.get("alternatives") or [] if alt.get("id") == a.alternative), None)
        if alternative is None:
            print(f"the manifest has no firmware.alternatives entry {a.alternative}", file=sys.stderr)
            return 1
        if a.git_dir:
            print("--git-dir is for the board's own firmware, not an alternative", file=sys.stderr)
            return 1
        fw = {"version": alternative.get("version"), "release": alternative.get("release"),
              "images": alternative.get("images", [])}
    tag = fw.get("release")
    if not tag:
        print("the manifest has no firmware.release: stage the board first (make stage-<BOARD>)", file=sys.stderr)
        return 1
    files = []
    for image in fw.get("images", []) + ([fw["universal"]] if fw.get("universal") else []):
        path = os.path.join(a.board_dir, image["url"])
        if not os.path.isfile(path):
            print(f"missing {path}: stage the board first", file=sys.stderr)
            return 1
        if image.get("sha256") and sha256(path) != image["sha256"]:
            print(f"{os.path.basename(path)} does not match the manifest's sha256", file=sys.stderr)
            return 1
        files.append(path)
    if not files:
        print("the manifest names no images", file=sys.stderr)
        return 1
    commit = None
    if a.git_dir:
        version = str(fw.get("version"))
        found = subprocess.run(["git", "-C", a.git_dir, "rev-parse", "--verify", "--quiet", f"{version}^{{commit}}"],
                               capture_output=True, text=True)
        if found.returncode != 0 or not found.stdout.strip():
            print(f"the image's version {version} is not a commit of {a.git_dir}: build it from a commit",
                  file=sys.stderr)
            return 1
        commit = found.stdout.strip()
    folder = os.path.dirname(files[0])
    descriptor = os.path.join(folder, "firmware.json")
    if os.path.isfile(descriptor):
        files.append(descriptor)
    staged_readme = os.path.join(folder, "README.md")
    if os.path.isfile(staged_readme):
        files.append(staged_readme)
    # the header bundle the editor compiles extension C++ against, named in firmware.json (the SpotPear micro:bit
    # firmware's, and an ESP32 board's with the CODAL-shaped runtime: `make headers-<BOARD>`, staged by stage.py)
    headers = {}
    if os.path.isfile(descriptor):
        with open(descriptor) as f:
            headers = json.load(f).get("headers") or {}
    if headers:
        path = os.path.join(folder, headers["file"])
        if not os.path.isfile(path):
            print(f"missing {path}: build the header bundle first", file=sys.stderr)
            return 1
        if sha256(path) != headers.get("sha256"):
            print(f"{headers['file']} does not match the sha256 in firmware.json", file=sys.stderr)
            return 1
        files.append(path)
    staged_licences = sorted(os.path.join(folder, name) for name in os.listdir(folder)
                             if name.startswith("LICENSE-") and name.endswith(".txt"))

    work = a.work_dir or os.path.join(folder, ".release")
    os.makedirs(work, exist_ok=True)
    sums = os.path.join(work, "SHA256SUMS")
    with open(sums, "w") as f:
        for path in files:
            f.write(f"{sha256(path)}  {os.path.basename(path)}\n")
    files.append(sums)
    for spec in a.license:
        name, _, path = spec.partition("=")
        target = os.path.join(work, f"LICENSE-{name}.txt")
        shutil.copyfile(path, target)
        files.append(target)
    files += staged_licences

    if alternative is not None:
        notes = (f"{manifest.get('id')}: {alternative.get('name')} {fw.get('version')}"
                 + (f" (SpotPear ABI {alternative['abi']})" if alternative.get("abi") else "")
                 + ". Built by SpotPear Blocks, not an official build: README.md says what it is, how it was built "
                 "and under which licences. Install it from SpotPear Blocks when the editor offers it. SHA256SUMS lists "
                 "every file.")
    elif fw.get("flasher") == "daplink":
        notes = (f"{manifest.get('id')}: the official MicroPython builds, unchanged (image set {fw.get('version')}). "
                 "README.md says where each file came from. Install from SpotPear Blocks (the connect dialog), or "
                 "copy the universal .hex onto the board's drive. SHA256SUMS lists every file.")
    else:
        notes = (f"{manifest.get('id')} firmware {fw.get('version')} (board API {fw.get('apiVersion', '?')}). "
                 "Flash it from SpotPear Blocks (the connect dialog), or with esptool at the addresses in "
                 "firmware.json."
                 + (f" {headers['file']} is the header bundle SpotPear Blocks compiles MakeCode extension C++ for "
                    "this firmware against." if headers else "")
                 + " SHA256SUMS lists every file.")
    create = ["gh", "release", "create", tag, "--repo", a.repo, "--title", tag, "--notes", notes, "--latest=false"]
    if commit:
        create += ["--target", commit]
    create += files
    if a.dry_run:
        print(" ".join(create[:6]) + " ...")
        for path in files:
            print(f"  {path}")
        return 0
    if subprocess.run(["gh", "release", "view", tag, "--repo", a.repo], capture_output=True).returncode == 0:
        print(f"release {tag} exists already in {a.repo}; releases are never replaced (stage a new version)",
              file=sys.stderr)
        return 1
    result = subprocess.run(create)
    return result.returncode


if __name__ == "__main__":
    sys.exit(main())
