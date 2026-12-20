# Lundodle

Lundodle is a shared multi-city map-quiz engine with two released editions:
[Malmödle](https://malmodle.albinmedoc.se) for Malmö and
[Lundodle](https://lundodle.albinmedoc.se) for Lund. Both use the same browser
game, day builder, Worker, build pipeline, and contributor workflows.

The public game asks ten map questions a day, with the same set for everyone.
It uses a city-specific vector map, works offline, and sends completed scores to
a Cloudflare Worker for the end-of-round comparison. Cloudflare is the sole
production target.

## What is stored

Your browser keeps today's round and a random ID. When a round ends, its scores
are sent with that ID. The server stores a hash of the ID, the day's set, the
scores, and when the round ended. There are no accounts, cookies, or analytics.
Aggregate daily results are public so players can compare scores.

## Running a released city locally

Requires Node 22.18 or later and the `gh` CLI. Install the development tools,
then prepare and serve a released city explicitly:

```sh
npm install
node scripts/prepare.mjs --city malmo
node scripts/serve.mjs --city malmo # http://127.0.0.1:8080
```

Replace `malmo` with `lund` to run the Lund edition.

[`CONTRIBUTING.md`](CONTRIBUTING.md) is the short operational entry point.
The [current architecture and contributor documentation](docs/README.md) is the
index for the shared engine, city data, content workflows, city onboarding, CI,
and deployment. Files under `plans/` are historical design records rather than
current instructions.

## Found a mistake?

Use "Rapportera ett fel" in the game or open an issue. City-owned places and
descriptions are JSON under `cities/<city>/learn/` and
`cities/<city>/places/`.

Map data © OpenMapTiles © OpenStreetMap contributors.
