#!/usr/bin/env python3
"""The importer regression's corpus: the extension repositories of the survey, each pinned to a commit, so that a
weekly run measures the importer and not the extensions changing (.github/workflows/makecode-regression.yml).

    corpus.py pin <survey-work-dir> > corpus.tsv      pin the repositories a fetch.sh run downloaded to their
                                                      current HEAD (git ls-remote, no API calls)
    corpus.py fetch <corpus.tsv> <work-dir>           download the files fetch.sh would, at the pinned commits, to
                                                      <work-dir>/src/<owner>_<repo>/ (npm run regression reads it)

corpus.tsv: one "<owner>/<repo><TAB><commit>" per line, sorted; "#" starts a comment. fetch lists each tree with
one GitHub API call per repository (GH_TOKEN or GITHUB_TOKEN when set, 4 at a time) and downloads the files from
raw.githubusercontent.com (8 at a time, with retries): pxt.json, the TypeScript (not .d.ts other than shims.d.ts
and enums.d.ts) and the C/C++/assembly, outside node_modules/, built/, .github/ and docs/, the same files fetch.sh
takes. Everything downloaded is data: written, never run. Files that cannot be had are listed in
<work-dir>/fetch-errors.txt; a repository whose tree cannot be listed fails the run.
"""
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

AGENT = {"User-Agent": "spotpear-makecode-regression"}
SOURCE = (".cpp", ".cc", ".c", ".h", ".hpp", ".s", ".asm")


def wanted(path):
    """fetch.sh's rule (step 4) for the files the survey and the importer read."""
    if not path or path.startswith(("node_modules/", "built/", ".github/", "docs/")):
        return False
    lower = path.lower()
    return (lower.endswith(SOURCE) or path == "pxt.json" or (lower.endswith(".ts") and not lower.endswith(".d.ts"))
            or lower.endswith(("shims.d.ts", "enums.d.ts")))


def read_corpus(path):
    out = []
    for line in open(path, encoding="utf-8"):
        line = line.split("#", 1)[0].strip()
        if line:
            repo, commit = line.split("\t")
            out.append((repo, commit))
    return out


def get(url, headers=None, tries=4):
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={**AGENT, **(headers or {})}),
                                        timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404 or attempt == tries - 1:
                raise
            # rate limited or a server error: wait, longer each time
            time.sleep(int(e.headers.get("Retry-After") or 0) or 5 * (attempt + 1))
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt == tries - 1:
                raise
            time.sleep(5 * (attempt + 1))


def pin(work):
    repos = sorted({line.split("\t")[0] for line in open(os.path.join(work, "fetch.txt"), encoding="utf-8")
                    if line.strip()})

    def head(repo):
        r = subprocess.run(["git", "ls-remote", f"https://github.com/{repo}.git", "HEAD"], capture_output=True,
                           text=True, timeout=120, env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
        return repo, (r.stdout.split() or [None])[0]

    with ThreadPoolExecutor(4) as pool:
        pinned = list(pool.map(head, repos))
    print("# The importer regression's corpus (tools/makecode-survey/corpus.py): <owner>/<repo> TAB <commit>.")
    for repo, commit in pinned:
        if commit:
            print(f"{repo}\t{commit}")
        else:
            print(f"{repo}: not reachable, left out", file=sys.stderr)


def fetch(corpus, work):
    pinned = read_corpus(corpus)
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    api = {"Accept": "application/vnd.github+json", **({"Authorization": f"Bearer {token}"} if token else {})}

    def tree(item):
        repo, commit = item
        try:
            data = json.loads(get(f"https://api.github.com/repos/{repo}/git/trees/{commit}?recursive=1", api))
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            return repo, commit, None, str(e)
        paths = [e["path"] for e in data.get("tree", []) if e.get("type") == "blob" and wanted(e["path"])]
        return repo, commit, paths, None

    with ThreadPoolExecutor(4) as pool:
        listed = list(pool.map(tree, pinned))
    unlisted = [(repo, err) for repo, _, paths, err in listed if paths is None]
    if unlisted:
        for repo, err in unlisted:
            print(f"{repo}: cannot list its tree ({err})", file=sys.stderr)
        sys.exit(f"{len(unlisted)} repositories of the corpus cannot be read: pin the corpus again (corpus.py pin)")
    trees = [(repo, commit, paths) for repo, commit, paths, _ in listed]

    src = os.path.join(work, "src")
    jobs = []
    for repo, commit, paths in trees:
        base = os.path.realpath(os.path.join(src, repo.replace("/", "_")))
        for p in paths:
            dest = os.path.realpath(os.path.join(base, p))
            if not dest.startswith(base + os.sep):
                continue
            url = f"https://raw.githubusercontent.com/{repo}/{commit}/{urllib.parse.quote(p)}"
            jobs.append((url, dest))

    def download(job):
        url, dest = job
        if os.path.isfile(dest):
            return None
        try:
            data = get(url)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            return f"{url}\t{e}"
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest + ".part", "wb") as f:
            f.write(data)
        os.replace(dest + ".part", dest)
        return None

    t0 = time.time()
    with ThreadPoolExecutor(8) as pool:
        errors = [e for e in pool.map(download, jobs) if e]
    with open(os.path.join(work, "fetch-errors.txt"), "w", encoding="utf-8") as f:
        f.write("".join(e + "\n" for e in errors))
    print(f"{len(pinned)} repositories, {len(jobs)} files ({len(errors)} not fetched) in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "pin":
        pin(sys.argv[2])
    elif len(sys.argv) == 4 and sys.argv[1] == "fetch":
        fetch(sys.argv[2], sys.argv[3])
    else:
        sys.exit(__doc__)
