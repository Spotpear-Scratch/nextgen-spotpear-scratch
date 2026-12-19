#!/usr/bin/env python3
"""The parts survey: writes openblocks/packages/spotpear-boards/parts/listing.json (docs/design-parts-catalogue.md)
from pinned copies of the driver and extension ecosystems. Run from the repository root:

    python3 -I tools/parts-survey/survey.py fetch      download the pinned inputs into the cache (once)
    python3 -I tools/parts-survey/survey.py build      write listing.json and the survey report
    python3 -I tools/parts-survey/survey.py all        both

Inputs (pinned in PINS below; the cache is ~/.cache/spotpear/parts-survey/ unless --cache says otherwise):
  - the Adafruit CircuitPython bundle, source release PINS["adafruit"] (`gh release download`)
  - micropython-lib at commit PINS["micropython-lib"] (a shallow git fetch of that commit)
  - the MakeCode survey of tools/makecode-survey (--survey, default ~/.cache/spotpear/ext-survey: fetch.sh's
    work folder, the repositories pinned in tools/makecode-survey/corpus.tsv) and the importer's results over it
    (openblocks/packages/spotpear-makecode-import/scripts/regression.mjs; `fetch` runs it when the results file is
    missing, after `npm run build` in that package)
  - the READMEs, at the pinned commits, of the surveyed extensions whose pxt.json has no description
  - cpp-coverage.json, a snapshot of the C++ coverage tool's results per extension (refreshed from its output
    files with --coverage-microbit / --coverage-esp32), used only to soften a target's answer for an extension
    with C++ (see partsurvey/listing.py)
  - SpotPear's own parts, packs and kits in openblocks/packages/spotpear-boards

Everything downloaded is data: read with ast.parse, tomllib, json and regular expressions, never imported or
run. Hand corrections go in tools/parts-survey/overrides.json, never in listing.json.
"""
import argparse
import json
import os
import subprocess
import sys
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)  # this tool's own modules; the downloads are never on the path

from partsurvey import adafruit, listing, makecode, mplib, spotpear  # noqa: E402

REPO = os.path.dirname(os.path.dirname(HERE))
PINS = {
    "adafruit": "20261219",
    "micropython-lib": "0fe96b4d29c5efcc6044a6b0d6aa1fc530b7ce9a",
    "makecode": "2026-12-17",  # the survey's fetch.sh run; tools/makecode-survey/corpus.tsv pins each repository
}
# The date written into listing.json: the newest of the pinned inputs, so the same inputs give the same file.
GENERATED = "2026-12-19"
BOARDS_PACKAGE = os.path.join(REPO, "openblocks", "packages", "spotpear-boards")
IMPORTER = os.path.join(REPO, "openblocks", "packages", "spotpear-makecode-import")
CORPUS = os.path.join(REPO, "tools", "makecode-survey", "corpus.tsv")
SOURCES = {
    "spotpear": {"name": "SpotPear Blocks"},
    "micropython-lib": {"name": "micropython-lib", "version": PINS["micropython-lib"],
                        "url": "https://github.com/micropython/micropython-lib"},
    "adafruit": {"name": "Adafruit CircuitPython bundle", "version": PINS["adafruit"],
                 "url": "https://github.com/adafruit/Adafruit_CircuitPython_Bundle"},
    "makecode": {"name": "MakeCode extensions", "version": PINS["makecode"],
                 "url": "https://makecode.microbit.org/extensions"},
}


def paths(args):
    cache = os.path.expanduser(args.cache)
    return {
        "cache": cache,
        "bundle_zip_dir": os.path.join(cache, f"adafruit-{PINS['adafruit']}-zip"),
        "bundle": os.path.join(cache, f"adafruit-{PINS['adafruit']}", f"adafruit-circuitpython-bundle-py-{PINS['adafruit']}"),
        "mplib": os.path.join(cache, f"micropython-lib-{PINS['micropython-lib'][:8]}"),
        "readmes": os.path.join(cache, "makecode-readme"),
        "results": os.path.join(cache, "makecode-import-results.json"),
        "survey": os.path.expanduser(args.survey),
    }


def fetch(args):
    p = paths(args)
    os.makedirs(p["cache"], exist_ok=True)
    if not os.path.isdir(p["bundle"]):
        os.makedirs(p["bundle_zip_dir"], exist_ok=True)
        pattern = f"adafruit-circuitpython-bundle-py-{PINS['adafruit']}.zip"
        zip_path = os.path.join(p["bundle_zip_dir"], pattern)
        if not os.path.exists(zip_path):
            subprocess.run(["gh", "release", "download", PINS["adafruit"], "-R", "adafruit/Adafruit_CircuitPython_Bundle",
                            "-p", "adafruit-circuitpython-bundle-py-*.zip", "-D", p["bundle_zip_dir"]], check=True)
        target = os.path.dirname(p["bundle"])
        with zipfile.ZipFile(zip_path) as z:
            for member in z.namelist():  # unpack below target only
                if member.startswith("/") or ".." in member.split("/"):
                    raise SystemExit(f"refusing archive member {member}")
            z.extractall(target)
        print("adafruit: unpacked", p["bundle"])
    if not os.path.isdir(os.path.join(p["mplib"], "micropython")):
        os.makedirs(p["mplib"], exist_ok=True)
        git = ["git", "-C", p["mplib"]]
        subprocess.run(git + ["init", "-q"], check=True)
        subprocess.run(git + ["fetch", "-q", "--depth", "1", "https://github.com/micropython/micropython-lib",
                              PINS["micropython-lib"]], check=True)
        subprocess.run(git + ["checkout", "-q", "FETCH_HEAD"], check=True)
        print("micropython-lib: checked out", PINS["micropython-lib"])
    if not os.path.exists(p["results"]):
        subprocess.run(["node", os.path.join(IMPORTER, "scripts", "regression.mjs"), os.path.join(p["survey"], "src"),
                        p["results"]], check=True, cwd=IMPORTER)
    fetch_readmes(p)


def fetch_readmes(p):
    """The README of each surveyed extension that has no description, at its pinned commit, from
    raw.githubusercontent.com (no API calls). A README that cannot be had is noted as an empty file."""
    commits = {}
    for line in open(CORPUS, encoding="utf-8"):
        if line.strip() and not line.startswith("#"):
            repo, commit = line.split()[:2]
            commits[repo.lower()] = commit
    src = os.path.join(p["survey"], "src")
    wanted = []
    for folder in sorted(os.listdir(src)):
        try:
            pxt = json.load(open(os.path.join(src, folder, "pxt.json"), encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not str(pxt.get("description") or "").strip():
            wanted.append(folder)
    got = 0
    for folder in wanted:
        out = os.path.join(p["readmes"], folder, "README.md")
        if os.path.exists(out):
            continue
        repo = makecode.folder_repo(folder)
        commit = commits.get(repo.lower(), "HEAD")
        os.makedirs(os.path.dirname(out), exist_ok=True)
        text = b""
        for name in ("README.md", "readme.md", "Readme.md"):
            url = f"https://raw.githubusercontent.com/{repo}/{commit}/{name}"
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "spotpear-parts-survey"})
                with urllib.request.urlopen(req, timeout=30) as r:
                    text = r.read(256 * 1024)
                break
            except OSError:
                continue
        with open(out, "wb") as fh:
            fh.write(text)
        got += 1
    print(f"makecode: {len(wanted)} extensions without a description, {got} READMEs fetched now")


def read_cpp_coverage(args):
    """{target: {lower-case repo: status}} from cpp-coverage.json, the tool's own snapshot of the C++ coverage
    tool's results; --coverage-microbit / --coverage-esp32 replace a target's part of the snapshot first."""
    path = os.path.join(HERE, "cpp-coverage.json")
    snap = json.load(open(path, encoding="utf-8")) if os.path.exists(path) else {}
    given = {"bbc-microbit": args.coverage_microbit, "esp32": args.coverage_esp32}
    if any(given.values()):
        for target, file in given.items():
            if file:
                snap[target] = dict(sorted(makecode.read_coverage(os.path.expanduser(file)).items()))
                snap.setdefault("files", {})[target] = os.path.basename(file)
        snap["_comment"] = ("Per extension with C++: the C++ coverage tool's status for that target's firmware "
                            "(linked, compile-error, link-error, ...). Written by survey.py build --coverage-*.")
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(dict(sorted(snap.items())), indent=1) + "\n")
    return {t: snap[t] for t in ("bbc-microbit", "esp32") if t in snap}


def build(args):
    p = paths(args)
    overrides = json.load(open(os.path.join(HERE, "overrides.json"), encoding="utf-8"))
    parts = spotpear.read_parts(BOARDS_PACKAGE)
    drivers = mplib.read_checkout(p["mplib"])
    libs = adafruit.read_bundle(p["bundle"])
    tiers = adafruit.tiers(libs)
    coverage = read_cpp_coverage(args)
    extensions = makecode.read_survey(p["survey"], p["results"], CORPUS, coverage, p["readmes"])
    entries, stats = listing.build(parts, drivers, PINS["micropython-lib"], libs, tiers, extensions, overrides)
    out = os.path.join(BOARDS_PACKAGE, "parts", "listing.json")
    listing.write_listing(out, entries, SOURCES, GENERATED)
    report = {
        "entries": len(entries),
        "records": {k: v for k, v in stats.items() if isinstance(v, int)},
        "adafruitTiers": {t: sum(1 for v in tiers.values() if v == t) for t in adafruit.TIER_ORDER},
        "makecodeSoftware": stats["makecode software"],
        "makecodeForks": stats["makecode forks"],
    }
    if args.report:
        with open(os.path.expanduser(args.report), "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=1, sort_keys=True)
    print(f"wrote {os.path.relpath(out, REPO)}: {len(entries)} entries")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("step", choices=["fetch", "build", "all"])
    ap.add_argument("--cache", default="~/.cache/spotpear/parts-survey")
    ap.add_argument("--survey", default="~/.cache/spotpear/ext-survey")
    ap.add_argument("--coverage-microbit", default="", help="a coverage-*.json of the C++ coverage tool for the "
                    "micro:bit firmware; refreshes cpp-coverage.json")
    ap.add_argument("--coverage-esp32", default="", help="the same for the ESP32 (C3) firmware")
    ap.add_argument("--report", default="", help="also write what was read and left out to this JSON file")
    args = ap.parse_args()
    if args.step in ("fetch", "all"):
        fetch(args)
    if args.step in ("build", "all"):
        build(args)


if __name__ == "__main__":
    main()
