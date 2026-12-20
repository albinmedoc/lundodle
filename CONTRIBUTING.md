# Working on Lundodle

Lundodle is a shared multi-city engine with released Malmö and Lund products.
This file keeps common operations close at hand and uses Malmö where a concrete
legacy-compatible example is needed. The
[current architecture and contributor documentation](docs/README.md) contains
the detailed system, content, city-onboarding, CI, and deployment guides.
Files under `plans/` are historical design records and may describe superseded
paths or commands; they are not current operational instructions.

## Running it locally

Needs Node 22.18 or later and the `gh` CLI. `npm install` fetches the tools:
`playwright-core` for the browser tests, `wrangler` for the Worker,
`typescript` for the type check and `knip` for finding what nothing uses. The site itself needs none of them: Node
takes the types away when it serves or builds the site.

```
node scripts/prepare.mjs --city malmo # fetch and build what the site and the tests need
node scripts/serve.mjs --city malmo   # http://127.0.0.1:8080
```

For quiz-only editorial changes, `node scripts/build-quiz.mjs --city malmo` alone
is enough for a local rebuild. Geometry or other map-input changes need the exact
dev-assets release described in [Adding and releasing content](docs/guides/adding-content.md#when-a-map-dev-assets-release-is-required).
The Check, the deploy, the Watch and the web session's hook run `prepare.mjs` too.

For an isolated unreleased city preview, provide a new absolute workspace outside the checkout:

Prerequisites are Node.js 22.18 or newer with npm 10, network access for npm and map downloads, `tar` and `curl`, Java 21+, `osmium`, an approximately 4 GB Java heap, and enough free disk space for dependencies and the downloaded OpenStreetMap extract.

```
npm run preview -- --city <id> --workspace /absolute/path
npm run preview:serve -- --city <id> --workspace /absolute/path --port 8080
```

The `unreleased-local-preview` build copies only tracked inputs and promotes pending content only in that copy. It does not publish, run Wrangler, create releases, or mutate this controller checkout. Success leaves the workspace for inspection and serving; failure removes the owned workspace. The standard `prepare.mjs` and `build.mjs` empty core failure remains unchanged and is still the release-readiness gate.

After stopping the server, remove a successful preview explicitly with `rm -rf -- /absolute/path`. The path must be the exact workspace printed by the build.

`serve.mjs` also answers the API, from an SQLite database in memory (or
`--db file`), and the day's numbers under `/live/` in place of the R2 bucket.
`--fake 200` fills today with 200 made-up players and `--trickle 10` adds one
more every 10 seconds. It serves `dev/`, which is never part of the built
site: `/dev/crowd.html` (the comparison card for made-up crowds),
`/dev/week.html` (the coming days' sets on the map), `/dev/frame.html` (the
game at a phone's, a tablet's or a desktop's size) and `/dev/review.html`
(the days sent in). A `POST` to `/dev/release` makes it serve the offline worker
as a new version, which is how the tests release.

## The day builder

`/bygg/` is the day builder, also at malmodle.albinmedoc.se/bygg. The end screen links to
it on a day a player earns it (`UNLOCK` in `src/app/crowd.mts`). A finished day
is sent to the Worker, which stores it in the `handmade` table under the same
player key as that browser's results. The builder stays out of the offline
worker and out of the name of the game's code cache, so changing it never
sends players a new version. `plans/handmade.md` has its decisions.

```
node scripts/handmade.mjs review --city malmo              # waiting days and suggested dates → build/malmo/review.json
node scripts/handmade.mjs take all --city malmo            # play every waiting day that can be scheduled
node scripts/handmade.mjs take 12 14 --city malmo          # or only days 12 and 14
node scripts/handmade.mjs take 12@2027-01-05 --city malmo   # or on that date, if it fits
node scripts/handmade.mjs decline 13 --city malmo          # leave day 13 out from now on
node scripts/handmade.mjs review --city malmo --db file.db # read serve.mjs's database instead of D1
```

Reading D1 goes through `wrangler`, so it needs a login to the Cloudflare
account. Nothing writes to D1: a taken day goes into `learn/days.json` and a
declined day's number into `learn/declined.json`. What makes a date fit a day
is in `scripts/handmade.mjs` and `scripts/lib/made.mts`. The `review-days`
skill in `.claude/skills/` takes the waiting days to a pull request.

## The data

The data paths below are relative to the selected `cities/<city>/` profile.

- `learn/core.json`: which names the game asks about, and under `since` the
  date each later name joined.
- `learn/pending.json`: what is on its way in. `areas`, `streets` and
  `bridges` list names the curated data already has, and `landmarks` holds
  whole place entries, shaped like those in `places/places.json`. The build
  checks every one, gives them to the day builder, and leaves them out of the
  game.
- `learn/played.json`: the set id of every day already played. A test deals
  each of them from the built data and fails if one differs.
- `learn/days.json`: days made by hand, under the date they are played, with
  the name to credit and each question's target, type and seed.
- `learn/declined.json`: the numbers of the days sent in that are left out.
- `learn/about.json`, `learn/bridges.json`, `learn/streets.json`: the
  descriptions, the bridges and the streets.
- `learn/sources.json`: a link for a name whose entry has none, and
  `unlinked`, the names shown without "Läs mer". A link stays only when the
  page is about exactly that thing: its own Swedish Wikipedia article, its
  page on malmo.se, or the place's own site, with English Wikipedia where
  there is no Swedish article. A place without a link gets one to Google Maps
  instead, and a street, area or bridge none (`readMore` in
  `src/app/questions.mts`).
- `learn/regions.json`: the delområden in each of the ten stadsdelar. The
  build merges them into the outlines a chain is asked within.
- `places/places.json`: the places the game asks about, each with its
  `category` and OpenStreetMap ids. `apart` names the place a place belongs
  with, a chain lists its `branches` and says how it is asked under `asked`,
  and `changes` maps a date to the fields that change on it (`CHANGEABLE` in
  `scripts/lib/quiz/places.mts`).
- `places/discovery-landmarks.json`: discovery and geocoding seeds for the
  collector. These are editorial leads, not canonical playable places.
- `places/longlist.json`: the wider pool the places came from, by category.
  The build takes the ones the game does not ask about as decoys for "Vad
  ligger här?" (`scripts/lib/quiz/decoys.mts`). The collector always rewrites
  this tracked production intermediate. Add `--report` to also generate the
  ignored review aid `places/longlist.md`; normal builds and clean checkouts do
  not require it.
- `places/parked.json`: archived future material for a possible picture
  question. Nothing reads it; keep it separate from playable `places.json`.
- `bbox.json`: the part of the world the map covers.

`build-quiz.mjs --all` builds every place rather than only the ones in
`core.json`, for the builder.

## Dating something

Whatever gets a date changes what a day asks, so it has to reach players
before that day: a browser on the old version deals the old set, and its
result is not counted.

```
node scripts/join.mjs areas streets bridges --city malmo          # every waiting name of those kinds, a week from today
node scripts/join.mjs landmarks --city malmo --on YYYY-MM-DD      # every waiting place, on that date, if far enough ahead
node scripts/join.mjs --city malmo --names "Kroksbäck, Hamngatan" # only these
node scripts/join.mjs areas --city malmo --dry                    # say what would happen, write nothing
```

`join.mjs` moves names from `learn/pending.json` to `learn/core.json` under a
date, and a place's entry to `places/places.json`. It writes nothing if a day
already played would change, or a day before the date would ask something
else. `plans/release.md` has what it guards against.

After `join.mjs` or `handmade.mjs take`: rebuild the quiz, run the tests,
open a pull request, and once it is merged start a release (below) at least
`SOONEST` days before the first date (`scripts/lib/made.mts`).

Three checks hold this together:

- `node scripts/check-dates.mjs --city malmo`, in the Check: a date that is new, changed
  or removed since `main` has to be `SOONEST` days ahead or more, and after
  the last day in `learn/played.json`.
- `node scripts/proof.mjs --city malmo`, in the Check: a pull request that changes none of the
  selected city's `city.json`, `bbox.json`, `learn/` or `places/` has to build the game
  `main` builds. One that means to change the game without touching the data
  carries the label `changes the game`.
- `node scripts/check-live.mjs --city <city>`, in the Watch: the live site has to deal the
  sets `main` deals for the days closest ahead, so a release that was
  forgotten is noticed.

## Rebuilding the map data

Needs `osmium` and Java 21. The Map data workflow
(`.github/workflows/map-data.yml`) runs these on every push to `main`, as
the first step of the Candidate workflow, and publishes the result as a
release, which `fetch-dev-assets.mjs` fetches:

```
scripts/build-basemap.sh --city malmo         # OpenStreetMap → .cache/malmo/map.pmtiles
node scripts/build-districts.mjs --city malmo # → build/malmo/data/districts.geojson
node scripts/build-streets.mjs --city malmo   # → .cache/malmo/streets.json
node scripts/build-shapes.mjs --city malmo    # → .cache/malmo/shapes.json
```

The workflow requires an explicit city. It publishes a city-qualified release
(`dev-assets-<city>-<hash>`) and archive (`dev-assets-<city>.tar.gz`) containing
only that city's generated namespace. The release is named after a hash of everything these steps read
(`scripts/lib/dev-assets.mts`): the four scripts and their pipeline/support modules,
the authoritative selected-city config (`city.json`), and the selected city's `bbox.json`,
`learn/bridges.json` and `places/places.json`, using only the fields the builders consume.
Discovery landmarks are intentionally excluded. Changing any hashed input
rebuilds the map data on the next push to `main`, from a fresh OpenStreetMap
extract. Until then the Check of a pull request that changes one fails at the
fetch: start the Map data workflow by hand on the pull request's branch,
which publishes the release its inputs name, and run the Check again.

Locally, `build-basemap.sh` downloads a new extract once the one it has is a
month old. `node scripts/places-collect.mjs --city malmo --refresh` fetches the
long list anew. The collector is currently Malmö-only; use the manual workflow
in [Adding and releasing content](docs/guides/adding-content.md) for other city
profiles.

## Tests

```
npm test                             # node --test 'test/*.test.mjs'
npm run test:live                    # node --test 'test/live/*.test.mjs'
node --test 'test/ahead/*.test.mjs'  # the coming week, played in a browser
```

Tests that need built data or a browser skip when those are missing, and the
Check fails if a single one skips. The browser is driven by `playwright-core`,
using its own Chromium or else the installed Chrome. Firefox and WebKit come
from `npx playwright-core install firefox webkit`. Firefox has no WebGL
without a display, so on a machine without one run the tests as
`HEADED=1 xvfb-run -a node --test 'test/*.test.mjs'`, as the Check does.

The browser tests play one day, `DAY` in `test/browser.mjs`, whatever day it
is, on a clock shifted to noon that day (`scripts/lib/clock.mts`). The days
to come are played by `test/ahead`, which the Watch runs.

`test/live` checks one explicitly selected deployed city and never finishes a
day, so it never posts a result or counts as a player. `TEST_CITY`, `SITE`,
`API_SITE` and `BUILD` select its city, canonical site, API site and built site.

## Hosting

Each released site and its API run as one city-owned Cloudflare Worker
(`cities/<city>/wrangler.jsonc`): the built site as static assets,
`src/worker/` for `/api/`, a D1 database for results, and a city-owned R2 bucket
for the day's numbers the end screen polls. Malmö uses
`data.malmodle.albinmedoc.se`; Lund uses `data.lundodle.albinmedoc.se`.
`plans/live.md` is historical Malmö setup rationale, not current multi-city
provisioning guidance.

A release is started by hand with an explicit released city: the Deploy workflow
(`.github/workflows/deploy.yml`), run on `main`, validates, builds and tests the site
once, migrates the database, deploys the Worker, and runs `test/live` against
its canonical domain. Cloudflare is the sole production publication target.
Nothing is released by a push. A failure after the release means fixing
forward; nothing is rolled back.

Every push to `main` builds a release candidate
(`.github/workflows/candidate.yml`): the site as tested in three browsers,
kept for 30 days as an artifact named `site-<city>-<sha>`.

`node scripts/build-site.mjs --city malmo` builds the same folder locally in
`build/malmo/site`.
Addresses the site no longer has, `MOVED` in `scripts/lib/site.mts`, get a
page that sends the visitor to the start page.

A player gets a new build the next time they open the site: the page switches
to it and reloads if nothing has been answered since it loaded, or else once
it is hidden (`src/app/sw.js`, and the handshake in `src/app/boot.mts`).

`.github/workflows/watch.yml` checks the live site: that the page and
`quiz.json` load, that the Worker answers a bad post with 400, that the live
site deals what `main` deals, and that the coming week can be played from
`main`. It writes nothing.

Set up once:

```
npx wrangler d1 create malmodle      # put the id in cities/malmo/wrangler.jsonc
```

and give the `production-malmo` GitHub Environment the secrets
`CLOUDFLARE_API_TOKEN` (Workers, D1, R2 and the `albinmedoc.se` zone, edit) and
`CLOUDFLARE_ACCOUNT_ID`. The `malmodle.albinmedoc.se` route and
`data.malmodle.albinmedoc.se` R2 custom domain must belong to that same
Cloudflare account.

Lund is separately isolated as Worker, D1 database, and R2 bucket `lundodle`,
route `lundodle.albinmedoc.se`, live-data domain
`data.lundodle.albinmedoc.se`, and GitHub Environment `production-lund`. Never
reuse Malmö's Worker, D1 UUID, R2 bucket, route, or environment for Lund.
