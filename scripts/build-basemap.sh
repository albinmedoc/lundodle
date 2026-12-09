#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
CONTEXT=$(node "$SCRIPT_DIR/map-context.mjs" "$@")
IFS=$'\t' read -r ROOT CITY_ID CITY_NAME CACHE SRC CLIP JAR OUT WEST SOUTH EAST NORTH MINZ MAXZ < <(
  node -e '
    const c = JSON.parse(process.argv[1]);
    console.log([c.root, c.cityId, c.cityName, c.cache, c.source, c.clip, c.planetiler, c.map,
      c.bbox.west, c.bbox.south, c.bbox.east, c.bbox.north, c.minZoom, c.maxZoom].join("\t"));
  ' "$CONTEXT"
)
cd "$ROOT"
mkdir -p "$CACHE"
echo "$CITY_NAME bbox: W$WEST S$SOUTH E$EAST N$NORTH"

if [ -x /opt/homebrew/opt/openjdk@21/bin/java ]; then
  export PATH="/opt/homebrew/opt/openjdk@21/bin:$PATH"
fi
command -v java >/dev/null || { echo "FATAL: java not found (need 21+)"; exit 1; }
command -v osmium >/dev/null || { echo "FATAL: osmium not found"; exit 1; }

PLANETILER_VERSION=v0.10.2
if [ ! -f "$JAR" ]; then
  echo "downloading planetiler.jar $PLANETILER_VERSION ..."
  jar_tmp="$JAR.$$.tmp"
  trap 'rm -f "${jar_tmp:-}" "${src_tmp:-}" "${clip_tmp:-}" "${out_tmp:-}"' EXIT
  curl -fSL -o "$jar_tmp" "https://github.com/onthegomap/planetiler/releases/download/$PLANETILER_VERSION/planetiler.jar"
  mv "$jar_tmp" "$JAR"
fi

GEOFABRIK="https://download.geofabrik.de/europe/sweden-latest.osm.pbf"
if [ -f "$SRC" ] && [ -z "$(find "$SRC" -mtime +30)" ]; then
  echo "using cached Sweden extract (< 30 days old)"
else
  echo "downloading Sweden extract ..."
  src_tmp="$SRC.$$.tmp"
  trap 'rm -f "${jar_tmp:-}" "${src_tmp:-}" "${clip_tmp:-}" "${out_tmp:-}"' EXIT
  curl -fSL --retry 3 -o "$src_tmp" "$GEOFABRIK"
  mv "$src_tmp" "$SRC"
fi

echo "clipping $CITY_NAME to bbox ..."
clip_tmp="$CACHE/.map.$$.tmp.osm.pbf"
trap 'rm -f "${jar_tmp:-}" "${src_tmp:-}" "${clip_tmp:-}" "${out_tmp:-}"' EXIT
osmium extract -b "$WEST,$SOUTH,$EAST,$NORTH" "$SRC" -o "$clip_tmp" --overwrite
mv "$clip_tmp" "$CLIP"

echo "tiling $CITY_NAME at z$MINZ-$MAXZ ..."
out_tmp="$CACHE/.map.$$.tmp.pmtiles"
trap 'rm -f "${jar_tmp:-}" "${src_tmp:-}" "${clip_tmp:-}" "${out_tmp:-}"' EXIT
java -Xmx4g -jar "$JAR" \
  --osm-path="$CLIP" \
  --bounds="$WEST,$SOUTH,$EAST,$NORTH" \
  --minzoom="$MINZ" --maxzoom="$MAXZ" --download --force \
  --exclude-layers=poi,housenumber,mountain_peak,aeroway \
  --output="$out_tmp"
mv "$out_tmp" "$OUT"
trap - EXIT

SIZE=$(node -e 'const fs=require("node:fs"); console.log(`${(fs.statSync(process.argv[1]).size/1024/1024).toFixed(1)} MB`)' "$OUT")
echo "OK: $OUT ($SIZE)"
