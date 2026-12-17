#!/usr/bin/env python3
"""Stage a board build into the board's folder in @spotpear/boards and write firmware.json.

Reads the ESP-IDF build's flasher_args.json (authoritative flash offsets and flash settings),
copies bootloader.bin, partition-table.bin and micropython.bin, and writes a descriptor:

    {"version": "<sha>", "apiVersion": "1.0.0", "chip": "esp32c3", "flashSize": "16MB",
     "flashMode": "dio", "flashFreq": "80m",
     "images": [{"name": "bootloader.bin", "addr": 0, "url": "..."}, ...]}

With --api/--api-dest the board's api.json (tools/gen_api.py) is copied next to the manifest and
--manifest gets firmware.version, firmware.apiVersion, the flash settings and firmware.images.
With --headers the firmware's header bundle (the .tar.gz the editor compiles MakeCode extension C++ against,
`make headers-<BOARD>`) goes next to the images and firmware.json names it (`headers`: file, size, sha256); a
bundle whose gzip header or tar entries carry a file time is refused (a published file carries no clock time).
Existing files in the destination are overwritten; nothing is deleted: images of another version
are moved to --previous-dir/previous-<version>/ (default board-firmware/.staged/<board>/, ignored
by git) so the boards package never accumulates old images.
"""
import argparse
import gzip
import hashlib
import json
import re
import os
import shutil
import sys
import tarfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))

# Always staged (the editor's flasher expects these three names); any further entry of the
# build's flash_files (e.g. ota_data_initial.bin for OTA layouts) is staged as well.
IMAGES = (
    ("bootloader.bin", "bootloader/bootloader.bin"),
    ("partition-table.bin", "partition_table/partition-table.bin"),
    ("micropython.bin", "micropython.bin"),
)


def embedded_version(path: str):
    """The X of the first "(version X)" in the image (MICROPY_HW_BOARD_NAME), or None."""
    with open(path, "rb") as f:
        data = f.read()
    i = data.find(b"(version ")
    if i < 0:
        return None
    j = data.find(b")", i)
    return data[i + 9:j].decode("ascii", "replace").strip()


def embedded_build_date(path: str):
    """The YYYY-MM-DD of MicroPython's "<version> on <date>" banner string in the image (the same
    text os.uname().version reports on the board), or None. <version> is "vX.Y.Z..." for a build from a
    tag and the commit ("483a622c44-dirty") for one from a commit after it."""
    with open(path, "rb") as f:
        data = f.read()
    m = re.search(rb"(?:v\d+\.\d+\.\d+|\b[0-9a-f]{7,40})[^\s\x00]* on (20\d\d-\d\d-\d\d)", data)
    return m.group(1).decode("ascii") if m else None


def bundle_times(path: str):
    """The file times a .tar.gz carries: the gzip header's MTIME and every tar entry's mtime that is not 0, as
    a list of "where: time" strings (empty for a bundle made with mtime 0 and gzip -n)."""
    with open(path, "rb") as f:
        head = f.read(10)
    if head[:2] != b"\x1f\x8b":
        raise ValueError(f"{path} is not a gzip file")
    found = []
    mtime = int.from_bytes(head[4:8], "little")
    if mtime:
        found.append(f"gzip header: {mtime}")
    if head[3] & 0x08:
        found.append("gzip header: a file name")
    with tarfile.open(path, "r:gz") as tar:
        for member in tar:
            if member.mtime:
                found.append(f"{member.name}: {member.mtime}")
            if member.pax_headers:
                found.append(f"{member.name}: pax header {sorted(member.pax_headers)}")
    return found


PRINT_WIDTH = 120  # prettier's printWidth in the boards package


def dump_pretty(value, indent=0, prefix=0):
    """JSON the way prettier formats the board manifests: objects and arrays of objects expanded
    with two-space indents, arrays of scalars on one line when the line fits PRINT_WIDTH."""
    pad = " " * indent
    if isinstance(value, dict):
        if not value:
            return "{}"
        items = []
        for k, v in value.items():
            head = f"{pad}  {json.dumps(k)}: "
            items.append(head + dump_pretty(v, indent + 2, len(head)))
        return "{\n" + ",\n".join(items) + "\n" + pad + "}"
    if isinstance(value, list):
        if not value:
            return "[]"
        if all(not isinstance(v, (dict, list)) for v in value):
            inline = "[" + ", ".join(json.dumps(v) for v in value) + "]"
            if prefix + len(inline) <= PRINT_WIDTH:
                return inline
        items = [f"{pad}  {dump_pretty(v, indent + 2, indent + 2)}" for v in value]
        return "[\n" + ",\n".join(items) + "\n" + pad + "]"
    return json.dumps(value)


MANIFEST_IMAGE_NAMES = {"bootloader.bin": "bootloader", "partition-table.bin": "partitionTable",
                        "micropython.bin": "app", "ota_data_initial.bin": "otaData"}


def update_manifest(path: str, desc: dict, api=None) -> dict:
    """Set firmware.version / apiVersion / chip / flash settings / images from the descriptor.
    Image addresses are written as "0x..." strings (the form the committed manifests use); every
    other key of the manifest is left alone."""
    with open(path) as f:
        manifest = json.load(f)
    fw = manifest.setdefault("firmware", {})
    fw["version"] = desc["version"]
    if desc.get("built"):
        fw["built"] = desc["built"]
    if api:
        fw["apiVersion"] = api["apiVersion"]
    for key in ("chip", "flashSize", "flashMode", "flashFreq"):
        if desc.get(key):
            fw[key] = desc[key]
    fw["images"] = [{"name": MANIFEST_IMAGE_NAMES.get(i["name"], i["name"]), "addr": "0x%x" % i["addr"],
                     "url": i["url"], "size": i["size"], "sha256": i["sha256"]} for i in desc["images"]]
    # The GitHub release the images are published under (docs/design-repo-migration.md decisions 4 and F):
    # fw-<board id>-<API version>-<image version>.
    parts = [manifest.get("id"), fw.get("apiVersion"), desc["version"]]
    fw["release"] = "fw-" + "-".join(str(x) for x in parts if x)
    with open(path, "w") as f:
        f.write(dump_pretty(manifest) + "\n")
    return manifest


def update_shared_manifest(path: str, main_manifest_path: str, main_manifest: dict) -> None:
    """A board that reuses another board's images (example-blink -> the C3): its firmware section becomes the main
    board's, every image URL made relative to the sharing manifest's folder."""
    with open(path) as f:
        manifest = json.load(f)
    fw = json.loads(json.dumps(main_manifest["firmware"]))
    main_dir = os.path.dirname(os.path.abspath(main_manifest_path))
    here = os.path.dirname(os.path.abspath(path))
    for image in fw.get("images", []):
        image["url"] = os.path.relpath(os.path.join(main_dir, image["url"]), here).replace(os.sep, "/")
    manifest["firmware"] = fw
    with open(path, "w") as f:
        f.write(dump_pretty(manifest) + "\n")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--board", required=True)
    ap.add_argument("--build-dir", required=True)
    ap.add_argument("--dest", required=True)
    ap.add_argument("--url-prefix", required=True, help="URL prefix relative to the GUI origin")
    ap.add_argument("--version", required=True, help="expected version (the current git HEAD)")
    ap.add_argument("--manifest", help="board manifest.json whose firmware.version/apiVersion/images get updated")
    ap.add_argument("--api", help="api.json generated for this build (tools/gen_api.py)")
    ap.add_argument("--api-dest", help="where to copy --api (the board folder next to manifest.json)")
    ap.add_argument("--shared-by", action="append", default=[],
                    help="a manifest.json that reuses these images (repeatable): its firmware section follows")
    ap.add_argument("--previous-dir", help="where images of another version are moved aside "
                    "(default board-firmware/.staged/<board>)")
    ap.add_argument("--headers", help="the firmware's header bundle (.headers.tar.gz): staged next to the images "
                    "and named in firmware.json")
    a = ap.parse_args()
    if a.api and not a.api_dest:
        print("--api needs --api-dest", file=sys.stderr)
        return 2
    if a.headers:
        if not os.path.isfile(a.headers):
            print(f"missing {a.headers}: run make headers-{a.board} first", file=sys.stderr)
            return 1
        try:
            times = bundle_times(a.headers)
        except (ValueError, OSError, tarfile.TarError, EOFError, gzip.BadGzipFile) as e:
            print(f"{a.headers}: not a .tar.gz ({e})", file=sys.stderr)
            return 1
        if times:
            print(f"{a.headers} carries file times (make it with tar entries of mtime 0 and gzip -n): "
                  + ", ".join(times[:5]) + (" ..." if len(times) > 5 else ""), file=sys.stderr)
            return 1

    # The descriptor must carry the version string embedded in micropython.bin (the editor
    # compares it with the board's banner), which is the HEAD at build time; warn if HEAD moved.
    embedded = embedded_version(os.path.join(a.build_dir, "micropython.bin"))
    if embedded is None:
        print("no '(version ...)' string found in micropython.bin", file=sys.stderr)
        return 1
    if embedded != a.version:
        print(f"warning: image was built as version {embedded}, HEAD is now {a.version}; "
              f"firmware.json uses {embedded}", file=sys.stderr)
    version = embedded

    api = None
    if a.api:
        with open(a.api) as f:
            api = json.load(f)
        app_path = os.path.join(a.build_dir, "micropython.bin")
        if os.path.getmtime(a.api) > os.path.getmtime(app_path) + 1:
            print(f"warning: {a.api} is newer than {app_path}: the API table may have changed "
                  f"since the build (run make build-{a.board} again)", file=sys.stderr)

    with open(os.path.join(a.build_dir, "flasher_args.json")) as f:
        fa = json.load(f)
    # {"0x0": "bootloader/bootloader.bin", "0x8000": "partition_table/partition-table.bin", "0x10000": "micropython.bin"}
    addr_of = {os.path.normpath(p): int(addr, 16) for addr, p in fa["flash_files"].items()}
    settings = fa["flash_settings"]
    chip = fa.get("extra_esptool_args", {}).get("chip", "")

    os.makedirs(a.dest, exist_ok=True)
    # One folder per version (firmware/<version>/, so a page holding an older manifest still finds its files).
    # Never lose an older staged image: the flat layout of before (firmware/*.bin) and any other version's
    # folder are moved aside into previous-<version>/ under --previous-dir (outside the boards package).
    previous_dir = a.previous_dir or os.path.join(os.path.dirname(HERE), ".staged", a.board)

    def keep_dir(old_ver):
        keep = os.path.join(previous_dir, "previous-" + old_ver)
        if os.path.isdir(keep) and os.listdir(keep):
            keep += time.strftime("-%Y%m%d-%H%M%S")
        os.makedirs(keep, exist_ok=True)
        return keep

    flat = [n for n in os.listdir(a.dest) if os.path.isfile(os.path.join(a.dest, n))]
    if flat:
        old_bin = os.path.join(a.dest, "micropython.bin")
        old_ver = (embedded_version(old_bin) if os.path.isfile(old_bin) else None) or "unknown"
        keep = keep_dir(old_ver)
        for name in flat:
            shutil.move(os.path.join(a.dest, name), os.path.join(keep, name))
        if a.manifest and os.path.exists(a.manifest):
            shutil.copyfile(a.manifest, os.path.join(keep, "manifest.json"))
        if a.api_dest and os.path.isfile(a.api_dest):
            shutil.copyfile(a.api_dest, os.path.join(keep, "api.json"))
        print(f"  moved the previous {old_ver} images to {keep}")
    for name in sorted(os.listdir(a.dest)):
        folder = os.path.join(a.dest, name)
        if name != version and os.path.isdir(folder):
            keep = keep_dir(name)
            for entry in os.listdir(folder):
                shutil.move(os.path.join(folder, entry), os.path.join(keep, entry))
            os.rmdir(folder)
            print(f"  moved the previous {name} images to {keep}")
    version_dir = os.path.join(a.dest, version)
    os.makedirs(version_dir, exist_ok=True)
    images = []
    known = {os.path.normpath(rel) for _, rel in IMAGES}
    extra = [(os.path.basename(p), p) for p in fa["flash_files"].values() if os.path.normpath(p) not in known]
    for name, rel in tuple(IMAGES) + tuple(extra):
        src = os.path.join(a.build_dir, rel)
        if not os.path.isfile(src):
            print(f"missing {src}", file=sys.stderr)
            return 1
        if os.path.normpath(rel) not in addr_of:
            print(f"{rel} has no flash offset in flasher_args.json", file=sys.stderr)
            return 1
        shutil.copyfile(src, os.path.join(version_dir, name))
        with open(src, "rb") as f:
            digest = hashlib.sha256(f.read()).hexdigest()
        images.append({"name": name, "addr": addr_of[os.path.normpath(rel)],
                       "url": f"{a.url_prefix}/{version}/{name}", "size": os.path.getsize(src), "sha256": digest})
    images.sort(key=lambda im: im["addr"])
    headers = None
    if a.headers:
        name = os.path.basename(a.headers)
        shutil.copyfile(a.headers, os.path.join(version_dir, name))
        with open(a.headers, "rb") as f:
            headers = {"file": name, "size": os.path.getsize(a.headers), "sha256": hashlib.sha256(f.read()).hexdigest()}

    desc = {
        "version": version,
        "built": embedded_build_date(os.path.join(a.build_dir, "micropython.bin")),
        "apiVersion": api["apiVersion"] if api else None,
        "board": a.board,
        "chip": chip,
        "flashSize": settings["flash_size"],
        "flashMode": settings["flash_mode"],
        "flashFreq": settings["flash_freq"],
        "images": images,
        "headers": headers,
    }
    for key in ("apiVersion", "built", "headers"):
        if desc[key] is None:
            del desc[key]
    with open(os.path.join(version_dir, "firmware.json"), "w") as f:
        json.dump(desc, f, indent=2)
        f.write("\n")
    for im in images:
        print(f"  0x{im['addr']:06x}  {im['size']:>8}  {version_dir}/{im['name']}")
    if headers:
        print(f"  {headers['size']:>18}  {version_dir}/{headers['file']}")
    if a.api:
        os.makedirs(os.path.dirname(os.path.abspath(a.api_dest)), exist_ok=True)
        shutil.copyfile(a.api, a.api_dest)
        print(f"  {a.api_dest} (api {api['apiVersion']}, {len(api.get('modules', {}))} modules)")
    if a.manifest and os.path.exists(a.manifest):
        main_manifest = update_manifest(a.manifest, desc, api)
        for shared in a.shared_by:
            update_shared_manifest(shared, a.manifest, main_manifest)
            print(f"  {shared}: shares these images")
        print(f"  {a.manifest}: firmware.version = {version}"
              + (f", firmware.apiVersion = {api['apiVersion']}" if api else ""))
    print(f"  {version_dir}/firmware.json (version {version}, {chip}, {settings['flash_size']} "
          f"{settings['flash_mode']} {settings['flash_freq']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
