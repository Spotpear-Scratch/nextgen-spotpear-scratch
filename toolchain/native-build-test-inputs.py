#!/usr/bin/env python3
"""Fetch what the gated clang.wasm tests of @spotpear/native-build need, as toolchain/native-build-tests.json pins
it, and set the environment variables those tests look for (NATIVE_BUILD_CLANG_WASM, NATIVE_BUILD_HEADERS, ...).

Each input comes from a GitHub release (gh release download) or a URL, and must match its pinned sha256 (and the
release's SHA256SUMS when it has one), or the script fails. A release that does not exist yet, or does not carry
the file, is a warning (::warning:: in GitHub Actions): its variable stays unset and its tests skip. A clang.wasm.gz
is unpacked to clang.wasm, an `unpack` .tar.gz into a folder.

    native-build-test-inputs.py --out DIR --repo OWNER/NAME [--local DIR ...]

Prints NAME=value for each variable set and appends the same lines to $GITHUB_ENV when it is set. A file already in
DIR, or in a --local folder (as the file name, with the pinned sha256), is used without downloading it. Needs gh
(with GH_TOKEN in CI) for the releases.
"""
import argparse
import gzip
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import urllib.request

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def warn(message):
    print(f"::warning::{message}" if os.environ.get("GITHUB_ACTIONS") else f"warning: {message}", flush=True)


def resolve(entry):
    """The input's source (release tag or URL), file name and sha256."""
    if "pin" in entry:
        with open(os.path.join(REPO_ROOT, entry["pin"])) as f:
            pin = json.load(f)
        return {"release": pin["tag"], "file": pin["file"], "sha256": pin["sha256"], "gunzip": True}
    return {"release": entry.get("release"), "url": entry.get("url"), "file": entry["file"],
            "sha256": entry["sha256"], "unpack": entry.get("unpack", False)}


def release_exists(tag, repo, known):
    if tag not in known:
        known[tag] = subprocess.run(["gh", "release", "view", tag, "--repo", repo],
                                    capture_output=True).returncode == 0
    return known[tag]


def fetch(src, out, repo, local_dirs, known):
    """The path of the input's file, checked; None when it is not available (warned)."""
    name, want = src["file"], src["sha256"]
    folder = os.path.join(out, src["release"] or "url")
    path = os.path.join(folder, name)
    for candidate in [path] + [os.path.join(d, name) for d in local_dirs]:
        if os.path.isfile(candidate) and sha256(candidate) == want:
            return candidate
    os.makedirs(folder, exist_ok=True)
    if src.get("url"):
        try:
            with urllib.request.urlopen(src["url"], timeout=60) as r, open(path + ".part", "wb") as f:
                shutil.copyfileobj(r, f)
        except OSError as e:
            warn(f"could not download {src['url']}: {e}")
            return None
        os.replace(path + ".part", path)
    else:
        tag = src["release"]
        if not release_exists(tag, repo, known):
            warn(f"{repo} has no release {tag} yet: the tests that need {name} are skipped")
            return None
        sums = os.path.join(folder, "SHA256SUMS")
        subprocess.run(["gh", "release", "download", tag, "--repo", repo, "--dir", folder, "--clobber",
                        "--pattern", name, "--pattern", "SHA256SUMS"], check=False)
        if not os.path.isfile(path):
            warn(f"release {tag} has no {name}: the tests that need it are skipped")
            return None
        if os.path.isfile(sums):
            listed = {line.split()[-1].lstrip("*"): line.split()[0] for line in open(sums) if line.strip()}
            if name in listed and listed[name] != sha256(path):
                raise SystemExit(f"{name} of {tag} does not match the release's SHA256SUMS")
    actual = sha256(path)
    if actual != want:
        raise SystemExit(f"{name} from {src.get('url') or src['release']} is {actual}, but the pin is {want}")
    return path


def unpack_tar(path, dest):
    if os.path.isdir(dest):
        shutil.rmtree(dest)
    os.makedirs(dest)
    with tarfile.open(path) as t:
        t.extractall(dest, filter="data")
    return dest


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--pins", default=os.path.join(REPO_ROOT, "toolchain", "native-build-tests.json"))
    ap.add_argument("--out", required=True, help="where the files are downloaded and unpacked")
    ap.add_argument("--repo", required=True, help="owner/name of the repository holding the releases")
    ap.add_argument("--local", action="append", default=[], help="a folder that may already hold pinned files")
    a = ap.parse_args(argv)
    out = os.path.abspath(a.out)
    with open(a.pins) as f:
        inputs = json.load(f)["inputs"]

    known, found = {}, {}
    for entry in inputs:
        src = resolve(entry)
        path = fetch(src, out, a.repo, a.local, known)
        if path is None:
            continue
        if src.get("gunzip"):
            wasm = os.path.join(out, src["release"], "clang.wasm")
            os.makedirs(os.path.dirname(wasm), exist_ok=True)
            if not os.path.isfile(wasm) or os.path.getmtime(wasm) < os.path.getmtime(path):
                with gzip.open(path) as g, open(wasm + ".part", "wb") as f:
                    shutil.copyfileobj(g, f)
                os.replace(wasm + ".part", wasm)
            path = wasm
        elif src.get("unpack"):
            path = unpack_tar(path, os.path.join(out, entry["env"].lower()))
        found[entry["env"]] = path

    lines = [f"{k}={v}" for k, v in found.items()]
    print("\n".join(lines))
    if os.environ.get("GITHUB_ENV") and lines:
        with open(os.environ["GITHUB_ENV"], "a") as f:
            f.write("\n".join(lines) + "\n")
    missing = [e["env"] for e in inputs if e["env"] not in found]
    print(f"{len(found)} of {len(inputs)} inputs ready" + (f"; not set: {', '.join(missing)}" if missing else ""),
          file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
