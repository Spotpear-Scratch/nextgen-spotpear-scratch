#!/bin/bash
# Collect the MakeCode micro:bit extensions used by the survey in README.MakeCode.md.
#
#   tools/makecode-survey/fetch.sh <work-dir>
#
# Needs: gh (signed in, for the GitHub API and code search), curl, python3.
# Everything downloaded is treated as data: the survey reads it, never runs it.
# Then run:
#   python3 -I tools/makecode-survey/analyse.py  <work-dir>/src <work-dir>/repos.txt <work-dir>/native.json
#   python3 -I tools/makecode-survey/classify.py <work-dir>/src <work-dir>/native.json docs/makecode
set -euo pipefail
W=${1:?work directory}
mkdir -p "$W"/trees "$W"/trees2 "$W"/src
cd "$W"

# 1. Microsoft's approved extension list for micro:bit.
gh api repos/microsoft/pxt-microbit/contents/targetconfig.json -H "Accept: application/vnd.github.raw" > targetconfig.json
python3 -I -c "
import json
for k in json.load(open('targetconfig.json'))['packages']['approvedRepoLib']: print(k)" > repos.txt

# 2. More extensions with C++, from GitHub code search (10 queries, 5 pages each).
: > search-raw.txt
for q in 'uBit.io extension:cpp' '"pxt.h" uBit extension:cpp' 'MicroBitPin extension:cpp' \
         'getPin extension:cpp "pxt.h"' 'registerWithDal extension:cpp' 'uBit.i2c extension:cpp' \
         'system_timer_current_time_us extension:cpp' '"pxt.h" Buffer extension:cpp' \
         'uBit.serial extension:cpp' 'MicroBitEvent extension:cpp'; do
  for p in 1 2 3 4 5; do
    gh api -X GET search/code -f q="$q" -f per_page=100 -f page=$p \
      --jq '.items[] | .repository.full_name' >> search-raw.txt 2>/dev/null || break
    sleep 7   # code search allows about 10 requests a minute
  done
done
sort -u search-raw.txt | grep -vxFf repos.txt > search-new.txt || true

# 3. File lists for every repository.
tree() { gh api "repos/$1/git/trees/HEAD?recursive=1" --jq '.tree[] | select(.type=="blob") | .path'; }
export -f tree
xargs -P 10 -I{} bash -c 'tree {} > trees/$(echo {} | tr / _).txt 2>/dev/null || rm -f trees/$(echo {} | tr / _).txt' < repos.txt
xargs -P 10 -I{} bash -c 'tree {} > trees2/$(echo {} | tr / _).txt 2>/dev/null || rm -f trees2/$(echo {} | tr / _).txt' < search-new.txt

# 4. Keep search finds that are extensions (pxt.json at the top, native code, not a copy of MakeCode itself).
python3 -I - <<'EOF'
import os
keep = []
for r in open('search-new.txt').read().split():
    f = 'trees2/' + r.replace('/', '_') + '.txt'
    if not os.path.exists(f):
        continue
    ps = set(open(f).read().split('\n'))
    if 'pxt.json' not in ps or 'pxtarget.json' in ps or any(x.startswith('libs/core/') for x in ps):
        continue
    if any(x.lower().endswith(('.cpp', '.c', '.s', '.asm')) for x in ps):
        keep.append(r)
open('search-keep.txt', 'w').write('\n'.join(keep) + '\n')
out = open('fetch.txt', 'w')
def add(r, d):
    for p in open(f'{d}/' + r.replace('/', '_') + '.txt').read().split('\n'):
        l = p.lower()
        if not p or p.startswith(('node_modules/', 'built/', '.github/', 'docs/')):
            continue
        if (l.endswith(('.cpp', '.cc', '.c', '.h', '.hpp', '.s', '.asm')) or p == 'pxt.json'
                or (l.endswith('.ts') and not l.endswith('.d.ts')) or l.endswith(('shims.d.ts', 'enums.d.ts'))):
            out.write(f'{r}\t{p}\n')
for r in open('repos.txt').read().split():
    if os.path.exists('trees/' + r.replace('/', '_') + '.txt'):
        add(r, 'trees')
for r in keep:
    add(r, 'trees2')
EOF

# 5. Download those files only.
while IFS=$'\t' read -r r p; do
  d="src/$(echo "$r" | tr / _)"
  mkdir -p "$d/$(dirname "$p")"
  printf '%s\t%s\n' "https://raw.githubusercontent.com/$r/HEAD/$p" "$d/$p"
done < fetch.txt | xargs -P 16 -L 1 -d '\n' bash -c 'IFS=$'"'"'\t'"'"' read -r u f <<< "$0"; curl -sfL --max-time 30 "$u" -o "$f" || echo "$u" >> fetch-errors.txt'
echo "done: $(ls src | wc -l) repositories"
