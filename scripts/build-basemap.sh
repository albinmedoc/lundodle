#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
ARGS=("$@")
CONTEXT=$(node "$SCRIPT_DIR/map-context.mjs" "${ARGS[@]}")
IFS=$'\t' read -r ROOT CITY_ID CITY_NAME CACHE_REL SRC_REL CLIP_REL JAR_REL OUT_REL WEST SOUTH EAST NORTH MINZ MAXZ < <(
  node -e '
    const c = JSON.parse(process.argv[1]);
    console.log([c.root, c.cityId, c.cityName, c.cache, c.source, c.clip, c.planetiler, c.map,
      c.bbox.west, c.bbox.south, c.bbox.east, c.bbox.north, c.minZoom, c.maxZoom].join("\t"));
  ' "$CONTEXT"
)
generated() { node "$SCRIPT_DIR/map-context.mjs" "${ARGS[@]}" --generated "$1"; }
cleanup() {
  for path in "${jar_tmp_rel:-}" "${src_tmp_rel:-}" "${clip_tmp_rel:-}" "${out_tmp_rel:-}"; do
    [ -z "$path" ] || rm -f "$(generated "$path" 2>/dev/null)" 2>/dev/null || true
  done
}
cd "$ROOT"
mkdir -p "$(generated "$CACHE_REL")"
echo "$CITY_NAME bbox: W$WEST S$SOUTH E$EAST N$NORTH"

if [ -x /opt/homebrew/opt/openjdk@21/bin/java ]; then
  export PATH="/opt/homebrew/opt/openjdk@21/bin:$PATH"
fi
command -v java >/dev/null || { echo "FATAL: java not found (need 21+)"; exit 1; }
command -v osmium >/dev/null || { echo "FATAL: osmium not found"; exit 1; }

PLANETILER_VERSION=v0.10.2
if [ ! -f "$(generated "$JAR_REL")" ]; then
  echo "downloading planetiler.jar $PLANETILER_VERSION ..."
  jar_tmp_rel="$JAR_REL.$$.tmp"
  trap cleanup EXIT
  curl -fSL -o "$(generated "$jar_tmp_rel")" "https://github.com/onthegomap/planetiler/releases/download/$PLANETILER_VERSION/planetiler.jar"
  mv "$(generated "$jar_tmp_rel")" "$(generated "$JAR_REL")"
fi

GEOFABRIK="https://download.geofabrik.de/europe/sweden-latest.osm.pbf"
if [ -f "$(generated "$SRC_REL")" ] && [ -z "$(find "$(generated "$SRC_REL")" -mtime +30)" ]; then
  echo "using cached Sweden extract (< 30 days old)"
else
  echo "downloading Sweden extract ..."
  src_tmp_rel="$SRC_REL.$$.tmp"
  trap cleanup EXIT
  curl -fSL --retry 3 -o "$(generated "$src_tmp_rel")" "$GEOFABRIK"
  mv "$(generated "$src_tmp_rel")" "$(generated "$SRC_REL")"
fi

echo "clipping $CITY_NAME to bbox ..."
clip_tmp_rel="$CACHE_REL/.map.$$.tmp.osm.pbf"
trap cleanup EXIT
osmium extract -b "$WEST,$SOUTH,$EAST,$NORTH" "$(generated "$SRC_REL")" -o "$(generated "$clip_tmp_rel")" --overwrite
mv "$(generated "$clip_tmp_rel")" "$(generated "$CLIP_REL")"

echo "tiling $CITY_NAME at z$MINZ-$MAXZ ..."
out_tmp_rel="$CACHE_REL/.map.$$.tmp.pmtiles"
trap cleanup EXIT
java -Xmx4g -jar "$(generated "$JAR_REL")" \
  --osm-path="$(generated "$CLIP_REL")" \
  --bounds="$WEST,$SOUTH,$EAST,$NORTH" \
  --minzoom="$MINZ" --maxzoom="$MAXZ" --download --force \
  --exclude-layers=poi,housenumber,mountain_peak,aeroway \
  --output="$(generated "$out_tmp_rel")"
mv "$(generated "$out_tmp_rel")" "$(generated "$OUT_REL")"
trap - EXIT

OUT=$(generated "$OUT_REL")
SIZE=$(node -e 'const fs=require("node:fs"); console.log(`${(fs.statSync(process.argv[1]).size/1024/1024).toFixed(1)} MB`)' "$OUT")
echo "OK: $OUT ($SIZE)"
