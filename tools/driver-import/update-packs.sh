#!/usr/bin/env bash
# Redraws the curated driver packs (packages/spotpear-boards/packs/drv-*) from their specs and curations: fetches
# each driver at its pinned version into the cache (sha256 checked), compiles it with mpy-cross, drafts the blocks,
# applies the curation and writes the pack's blocks.json. pack.json (with its icon) is kept; the script stops when
# its fetch list no longer matches the spec's. Nothing fetched is run, and nothing fetched lands in the repository.
#   tools/driver-import/update-packs.sh [id ...]      (default: every spec)
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
OPENBLOCKS=$HERE/../../openblocks
WORK=${DRIVER_IMPORT_WORK:-$HOME/claude-work/scratch/spotpear/driver-import/drafts}
ids=("$@")
if [ ${#ids[@]} -eq 0 ]; then
  for spec in "$HERE"/specs/*.json; do ids+=("$(basename "$spec" .json)"); done
fi
(cd "$OPENBLOCKS/packages/spotpear-boards" && npm run build >/dev/null)
(cd "$OPENBLOCKS/packages/spotpear-driver-import" && npm run build >/dev/null)
for id in "${ids[@]}"; do
  out=$WORK/$id
  (cd "$OPENBLOCKS/packages/spotpear-driver-import" &&
    node scripts/draft.mjs "$HERE/specs/$id.json" --out "$out" --curation "$HERE/curation/$id.json")
  pack=$OPENBLOCKS/packages/spotpear-boards/packs/$id
  mkdir -p "$pack"
  if [ -f "$pack/pack.json" ]; then
    node -e '
      const fs = require("fs")
      const [a, b] = process.argv.slice(1).map((f) => JSON.stringify(JSON.parse(fs.readFileSync(f, "utf8")).fetch))
      if (a !== b) { console.error(process.argv[1] + ": fetch differs from the spec; update it by hand"); process.exit(1) }
    ' "$pack/pack.json" "$out/pack.json"
  else
    cp "$out/pack.json" "$pack/pack.json"
  fi
  cp "$out/blocks.json" "$pack/blocks.json"
done
(cd "$OPENBLOCKS/packages/spotpear-boards" && npx prettier --write packs/drv-*/*.json >/dev/null)
