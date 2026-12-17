#!/usr/bin/env python3
"""Put the firmware images onto the site from the GitHub releases (docs/design-repo-migration.md decision 6).

A page reads images from its own site, because a browser page cannot read a release download (no CORS header).
For every board manifest with a `firmware.release`, the release it names and the 5 newest other releases of the
same board (tags `fw-<board id>-...`) are downloaded to <site-dir>/<board id>/firmware/<version>/, so a page still
holding an older manifest finds its files. A board whose manifest names another board's release (example-blink
flashes the C3's image) downloads nothing. The releases of `firmware.alternatives` (the SpotPear micro:bit firmware
next to the official one) are downloaded too. A release brings its images, `firmware.json`, `SHA256SUMS` and the
header bundles the editor compiles extension C++ against (`*.headers.tar.gz`). Every board's current images, the
alternatives' included, are then checked against its manifest.

    site_firmware.py --boards-dir <boards> --site-dir <build>/static/boards --repo <owner/name> [--keep 6]
"""
import argparse
import hashlib
import json
import os
import subprocess
import sys


def gh_json(argv):
    result = subprocess.run(argv, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"{' '.join(argv[:3])} failed: {getattr(result, 'stderr', '')}")
    return json.loads(result.stdout or "[]")


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--boards-dir", required=True, help="the boards folder of @spotpear/boards")
    ap.add_argument("--site-dir", required=True, help="where the site serves boards from (static/boards)")
    ap.add_argument("--repo", required=True, help="owner/name of the repository holding the releases")
    ap.add_argument("--keep", type=int, default=6, help="releases per board: the current one and the newest others")
    a = ap.parse_args(argv)

    releases = gh_json(["gh", "release", "list", "--repo", a.repo, "--limit", "1000", "--json", "tagName,createdAt"])
    releases.sort(key=lambda r: r["createdAt"], reverse=True)
    tags = {r["tagName"] for r in releases}
    status = 0
    checks = []  # (board id, firmware): every board's current images are checked once all are downloaded
    for board_id in sorted(os.listdir(a.boards_dir)):
        manifest_path = os.path.join(a.boards_dir, board_id, "manifest.json")
        if not os.path.isfile(manifest_path):
            continue  # a shared block set, not a board
        with open(manifest_path) as f:
            manifest = json.load(f)
        fw = manifest.get("firmware") or {}
        current = fw.get("release")
        if not current:
            continue
        if current not in tags:
            print(f"{board_id}: the manifest names release {current}, which does not exist in {a.repo}",
                  file=sys.stderr)
            status = 1
            continue
        checks.append((board_id, fw))
        if not current.startswith(f"fw-{board_id}-"):
            continue  # another board's image (example-blink flashes the C3's): that board downloads it
        mine = [r["tagName"] for r in releases if r["tagName"].startswith(f"fw-{board_id}-")]
        chosen = [current] + [t for t in mine if t != current][: a.keep - 1]
        alternatives = [alt for alt in fw.get("alternatives") or [] if alt.get("release")]
        for alt in alternatives:
            if alt["release"] not in tags:
                print(f"{board_id}: the manifest names release {alt['release']}, which does not exist in {a.repo}",
                      file=sys.stderr)
                status = 1
            elif alt["release"] not in chosen:
                chosen.append(alt["release"])
        for tag in chosen:
            version = tag.rsplit("-", 1)[-1]
            out = os.path.join(a.site_dir, board_id, "firmware", version)
            os.makedirs(out, exist_ok=True)
            subprocess.run(["gh", "release", "download", tag, "--repo", a.repo, "--dir", out, "--clobber",
                            "--pattern", "*.bin", "--pattern", "*.hex", "--pattern", "firmware.json",
                            "--pattern", "SHA256SUMS", "--pattern", "*.headers.tar.gz"], check=True)
            print(f"  {board_id}: {tag} -> {out}")
    for board_id, fw in checks:
        alternative_images = [image for alt in fw.get("alternatives") or [] for image in alt.get("images", [])]
        for image in fw.get("images", []) + ([fw["universal"]] if fw.get("universal") else []) + alternative_images:
            path = os.path.normpath(os.path.join(a.site_dir, board_id, image["url"]))
            if not os.path.isfile(path):
                print(f"{board_id}: {image['url']} is not on the site", file=sys.stderr)
                status = 1
                continue
            with open(path, "rb") as f:
                actual = hashlib.sha256(f.read()).hexdigest()
            if image.get("sha256") and actual != image["sha256"]:
                print(f"{board_id}: {image['url']} does not match the manifest's sha256", file=sys.stderr)
                status = 1
    return status


if __name__ == "__main__":
    sys.exit(main())
