#!/usr/bin/env python3
"""Stage the official MicroPython builds for the BBC micro:bit (docs/design-microbit.md).

SpotPear Blocks installs the micro:bit's own MicroPython, unchanged. `microbit/sources.json` names each official
file: where it is published, its size and its sha256. This tool downloads them (or takes them from --from-dir),
refuses a file that differs, makes the universal hex of both (the file to copy onto the MICROBIT drive by hand)
and puts into boards/bbc-microbit/firmware/<version>/:

    the two official .hex files, the universal .hex, the licence of each build,
    firmware.json (what is here, machine-readable) and README.md (where every file came from)

It then writes the manifest's `firmware` block. Nothing is published: `make release-microbit` does that.

    stage_microbit.py --sources microbit/sources.json --board-dir <boards/bbc-microbit> [--from-dir DIR]
"""
import argparse
import hashlib
import json
import os
import subprocess
import sys
import urllib.request

from stage import dump_pretty

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = "Spotpear-Scratch/nextgen-spotpear-scratch"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def download(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "stage-microbit"})
    with urllib.request.urlopen(request, timeout=120) as response:
        return response.read()


def obtain(name: str, url: str, from_dir, fetch) -> bytes:
    """The file's bytes: from --from-dir when it is there, else downloaded."""
    if from_dir:
        path = os.path.join(from_dir, name)
        if os.path.isfile(path):
            with open(path, "rb") as f:
                return f.read()
    return fetch(url)


def node_universal(out: str, parts) -> str:
    """Make the universal hex with tools/universal_hex.mjs; returns the library's version."""
    argv = ["node", os.path.join(HERE, "universal_hex.mjs"), out] + [f"{board_id}={path}" for board_id, path in parts]
    result = subprocess.run(argv, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"universal_hex.mjs failed: {result.stderr.strip()}")
    return result.stdout.strip()


def readme(sources, images, universal, library) -> str:
    rows = "\n".join(
        f"| `{i['file']}` | {i['for']} | {i['micropython']} | [{i['url'].split('/')[4]} {i['page'].rsplit('/', 1)[-1]}]"
        f"({i['page']}) | {i['published']} | {i['size']} | `{i['sha256']}` |" for i in images)
    licences = "\n".join(
        f"- `{i['file']}`: {i['license']['name']}, © {i['license']['holder']}. The text is `{i['license']['file']}`, "
        f"copied from <{i['license']['url']}>." for i in images)
    made_from = " and ".join(f"`{i['file']}` (board id {i['universalBoardId']})" for i in images)
    downloads = "\n".join(f"    curl -LO {i['url']}" for i in images)
    return f"""# MicroPython for the BBC micro:bit, as SpotPear Blocks installs it

Image set `{sources['version']}` for the board `{sources['board']}`.

**These are the official MicroPython builds for the BBC micro:bit, unchanged.** SpotPear Blocks did not build
them and did not modify them. They are copied here for one reason: a web page cannot read a download from another
project's GitHub release (those downloads carry no cross-origin header), and the editor installs MicroPython from
its own site, which is filled from this release.

## Where each file came from

| File | For | MicroPython | Copied from | Published | Bytes | SHA-256 |
| - | - | - | - | - | - | - |
{rows}

Both were downloaded from the links above over HTTPS and compared with the size and SHA-256 recorded in
`board-firmware/microbit/sources.json` of <https://github.com/{REPO}>; a file that differs is refused.

`{universal['file']}` ({universal['size']} bytes, SHA-256 `{universal['sha256']}`) is the two files above in one
"universal hex", which either micro:bit accepts. It was made here, not upstream, from {made_from} with
`@microbit/microbit-universal-hex` {library} (`createUniversalHex`), the micro:bit Educational Foundation's own
library. Nothing else was added: the tool that made it split it again and found, for each board, the same
bytes at the same addresses as in that board's file.

## Checking the files yourself

    sha256sum -c SHA256SUMS

and, to compare the two official files with their source:

{downloads}

## Installing

- From SpotPear Blocks: choose the BBC micro:bit, connect, and press Install. The editor sends the file for the
  board it finds (V1 or V2) through the board's USB interface.
- By hand: plug the micro:bit in and copy `{universal['file']}` onto the `MICROBIT` drive. The board restarts
  with MicroPython when the copy ends.

## Licences

{licences}

Each build also contains other software under its own licence, such as the micro:bit runtime it is built on; the
two repositories linked above name them.
"""


def main(argv=None, fetch=download, universal_maker=node_universal) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--sources", required=True, help="microbit/sources.json: the official files and their sha256")
    ap.add_argument("--board-dir", required=True, help="the board folder holding manifest.json")
    ap.add_argument("--from-dir", help="take files that are already downloaded from here, by name")
    a = ap.parse_args(argv)

    with open(a.sources) as f:
        sources = json.load(f)
    version = sources["version"]
    folder = os.path.join(a.board_dir, "firmware", version)
    os.makedirs(folder, exist_ok=True)

    manifest_images = []
    for image in sources["images"]:
        for what, name, url, expected in (
                ("image", image["file"], image["url"], image["sha256"]),
                ("licence", image["license"]["file"], image["license"]["url"], image["license"]["sha256"])):
            data = obtain(name, url, a.from_dir, fetch)
            if sha256(data) != expected or (what == "image" and len(data) != image["size"]):
                print(f"{name} is not the file {os.path.basename(a.sources)} names (sha256 {sha256(data)}, "
                      f"expected {expected}): nothing was staged from {url}", file=sys.stderr)
                return 1
            with open(os.path.join(folder, name), "wb") as f:
                f.write(data)
        manifest_images.append({"name": image["name"], "url": f"firmware/{version}/{image['file']}",
                                "size": image["size"], "sha256": image["sha256"],
                                "usbBoardIds": image["usbBoardIds"]})

    universal_path = os.path.join(folder, sources["universal"]["file"])
    library = universal_maker(universal_path, [(i["universalBoardId"], os.path.join(folder, i["file"]))
                                               for i in sources["images"]])
    with open(universal_path, "rb") as f:
        data = f.read()
    universal = {"file": sources["universal"]["file"], "size": len(data), "sha256": sha256(data)}

    firmware = {
        "version": version,
        "flasher": "daplink",
        "release": f"fw-{sources['board']}-{version}",
        "images": manifest_images,
        "universal": {"url": f"firmware/{version}/{universal['file']}", "size": universal["size"],
                      "sha256": universal["sha256"]},
    }
    with open(os.path.join(folder, "firmware.json"), "w") as f:
        json.dump({"board": sources["board"], "version": version, "flasher": "daplink",
                   "images": [{k: i[k] for k in ("name", "file", "micropython", "url", "page", "published", "size",
                                                 "sha256", "usbBoardIds")} for i in sources["images"]],
                   "universal": dict(universal, madeWith=f"@microbit/microbit-universal-hex {library}")}, f, indent=2)
        f.write("\n")
    with open(os.path.join(folder, "README.md"), "w") as f:
        f.write(readme(sources, sources["images"], universal, library))

    manifest_path = os.path.join(a.board_dir, "manifest.json")
    with open(manifest_path) as f:
        manifest = json.load(f)
    if manifest.get("firmware") != firmware:
        # `firmware` sits after `connection`, as in the other boards' manifests
        rebuilt = {}
        for key, value in manifest.items():
            if key == "firmware":
                continue
            rebuilt[key] = value
            if key == "connection":
                rebuilt["firmware"] = firmware
        rebuilt.setdefault("firmware", firmware)
        with open(manifest_path, "w") as f:
            f.write(dump_pretty(rebuilt) + "\n")
    print(f"staged {sources['board']} {version} in {folder}:")
    for name in sorted(os.listdir(folder)):
        print(f"  {name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
