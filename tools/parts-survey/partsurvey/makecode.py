"""The MakeCode extension survey (tools/makecode-survey): one record per downloaded extension.

Reads data only: each extension's pxt.json and TypeScript (as text), Microsoft's targetconfig.json (the approved
repositories and their tags), the importer's per-extension results (openblocks/packages/spotpear-makecode-import
scripts/regression.mjs) and, as a second opinion for extensions with C++, the C++ coverage of each firmware.
"""
import json
import os
import re

from . import common

# Signs that an extension drives hardware outside the micro:bit: buses, pins, serial redirection, LED strips.
_HARDWARE = re.compile(
    r"\bpins\.(?:i2c\w*|spi\w*|digital\w*|analog\w*|servo\w*|pulse\w*|setPull|onPulsed|setEvents|map)\b|"
    r"\bserial\.redirect|\bws2812b\.|\blight\.sendWS2812|\bneopixel\.|\bAnalogPin\.|\bDigitalPin\.|"
    r"\bpins\.P\d+\b|\bmotors?\b|\bsonar\.",
)
_HARDWARE_DEPENDENCIES = re.compile(r"neopixel|ws2812|sonar|servo|motor|grove|i2c|lcd|oled", re.I)


def folder_repo(folder):
    """"owner_repo" (fetch.sh's folder name) as "owner/repo": GitHub owners have no underscore."""
    owner, repo = folder.split("_", 1)
    return f"{owner}/{repo}"


def _read_ts(path, pxt):
    texts = []
    for name in pxt.get("files", []):
        if isinstance(name, str) and name.endswith(".ts") and ".." not in name:
            p = os.path.join(path, name)
            if os.path.isfile(p):
                texts.append(open(p, encoding="utf-8", errors="replace").read())
    return "\n".join(texts)


def _per_target(result):
    """What the importer's result says for each target: "all" blocks work, "some" or "none"."""
    if result.get("outcome") != "valid":
        return {"bbc-microbit": "none", "esp32": "none"}
    blocks = result.get("blocks", 0)
    out = {"bbc-microbit": "all" if result.get("flagged", 0) == 0 else "some"}
    esp = (result.get("targets") or {}).get("esp32", {})
    unavailable = esp.get("unavailable", 0)
    if result.get("flagged", 0) == 0 and unavailable == 0 and not esp.get("flagged"):
        out["esp32"] = "all"
    elif unavailable < blocks:
        out["esp32"] = "some"
    else:
        out["esp32"] = "none"
    return out


def _esp32_only_native(result):
    """Whether every block left out on the ESP32 is left out only for want of the extension's C++."""
    reasons = ((result.get("targets") or {}).get("esp32") or {}).get("reasons", [])
    return bool(reasons) and all("native module" in r for r in reasons)


def read_coverage(path):
    """{lower-case repo: status} from a coverage-*.json of the C++ coverage tool, or {} when there is none."""
    if not path or not os.path.exists(path):
        return {}
    data = json.load(open(path, encoding="utf-8"))
    return {r["repo"].lower(): r["status"] for r in data.get("results", [])}


def read_survey(survey, results_path, corpus_path=None, coverage=None, readmes=None):
    """Every extension of the survey, by "owner/repo".

    survey: the folder with src/ and targetconfig.json; results_path: regression.mjs's results JSON; corpus_path:
    corpus.tsv (the commit each repository is pinned to); coverage: {"bbc-microbit": {repo: status}, "esp32": …}
    from the C++ coverage tool (see read_coverage); readmes: a folder of <owner>_<repo>/README.md for extensions without a description.
    """
    config = json.load(open(os.path.join(survey, "targetconfig.json"), encoding="utf-8"))
    approved = {k.lower(): v for k, v in config["packages"]["approvedRepoLib"].items()}
    results = {r["name"]: r for r in json.load(open(results_path, encoding="utf-8"))}
    commits = {}
    if corpus_path and os.path.exists(corpus_path):
        for line in open(corpus_path, encoding="utf-8"):
            if line.strip() and not line.startswith("#"):
                repo, commit = line.split()[:2]
                commits[repo.lower()] = commit
    cover = coverage or {}
    out = {}
    src = os.path.join(survey, "src")
    for folder in sorted(os.listdir(src)):
        path = os.path.join(src, folder)
        pxt_path = os.path.join(path, "pxt.json")
        if not os.path.isfile(pxt_path):
            continue
        try:
            pxt = json.load(open(pxt_path, encoding="utf-8"))
        except ValueError:
            continue
        repo = folder_repo(folder)
        info = approved.get(repo.lower())
        ts = _read_ts(path, pxt)
        cpp = [f for f in pxt.get("files", []) if isinstance(f, str) and f.endswith((".cpp", ".c", ".h"))]
        deps = sorted(str(k) for k in (pxt.get("dependencies") or {}) if k not in ("core", "radio", "microphone"))
        description = " ".join(str(pxt.get("description") or "").split())
        readme = os.path.join(readmes, folder, "README.md") if readmes else ""
        description_field = "pxt.description" if description else ""
        if not description and readme and os.path.exists(readme):
            description = common.first_paragraph(open(readme, encoding="utf-8", errors="replace").read())
            description_field = "readme" if description else ""
        result = results.get(folder, {"outcome": "missing"})
        licence = pxt.get("license")
        out[repo] = {
            "repo": repo,
            "folder": folder,
            "approved": info is not None,
            "tags": list(info.get("tags", [])) if info else [],
            "name": str(pxt.get("name") or repo.split("/")[1]),
            "description": description,
            "descriptionField": description_field,
            "licence": licence if isinstance(licence, str) and licence.strip() else "",
            "dependencies": deps,
            "hardware": bool(_HARDWARE.search(ts)) or bool(cpp) or any(_HARDWARE_DEPENDENCIES.search(d) for d in deps),
            "addresses": common.addresses_in_typescript(ts),
            "commit": commits.get(repo.lower(), ""),
            "outcome": result.get("outcome"),
            "error": (result.get("error") or "").split("\n")[0].removeprefix("ImportError: "),
            "blocks": result.get("blocks", 0),
            "native": result.get("native", 0),
            "targets": _per_target(result),
            "esp32OnlyNative": _esp32_only_native(result),
            "cpp": {target: c.get(repo.lower()) for target, c in cover.items()},
        }
    return out
