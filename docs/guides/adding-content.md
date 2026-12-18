# Adding and releasing city content

This guide is the operational procedure for city editorial work. It complements [City data ownership](../architecture/city-data.md), which classifies every source and intermediate. Always select the city explicitly; replace `<id>` and dates before running commands.

```sh
node scripts/build-quiz.mjs --city <id>
node scripts/build-quiz.mjs --city <id> --all
```

Do not use files under `plans/` as current command documentation. They preserve historical rationale and may contain pre-migration paths.

## Content states

| State | Current path | Meaning |
|---|---|---|
| Discovery/research | `cities/<id>/places/discovery-landmarks.json`, `cities/<id>/places/research/*.json` | Leads and rationale. Not playable and not automatically promoted. |
| Longlist | `cities/<id>/places/longlist.json` | Generated, checked-in candidate/decoy intermediate. Consumed by quiz/builder code, but not canonical place content. |
| Pending | `cities/<id>/learn/pending.json` | Production-shaped content intentionally waiting for release. Pending landmarks are full records; other sections name canonical records. Included in `quiz-all.json`, excluded from normal `quiz.json`. |
| Canonical | `places/places.json`, `learn/about.json`, `learn/streets.json`, `learn/bridges.json`, generated district/street/shape data | Authoritative content and geometry sources. Canonical does not necessarily mean playable. |
| Core | `cities/<id>/learn/core.json` | Names eligible for normal gameplay. Every core name must resolve to its authoritative source. |
| Scheduled eligibility | `learn/core.json` under `since` | Delays a core name until a date. A name must already be in core and may occur under only one `since` date. |
| Handmade day | `learn/days.json` | A reviewed ten-question day that overrides generated dealing on its date. |
| Played lock | `learn/played.json` | Immutable date-to-set-ID history used to reject retroactive changes. |
| Declined submission | `learn/declined.json` | Editorial submission IDs omitted from future handmade review. It does not change quiz content. |

```mermaid
flowchart TD
    Lead["Discovery, research, or submitted suggestion"] --> Kind{Content kind}
    Kind -->|Landmark| Research["discovery-landmarks.json or places/research"]
    Research --> Resolve["resolve-landmarks.mjs and manual verification"]
    Resolve --> Longlist["places/longlist.json\nMalmö collector only when applicable"]
    Longlist --> Curate["Curate complete pending PlaceEntry"]

    Kind -->|Street| Street["Canonical learn/streets.json record"]
    Kind -->|Bridge| Bridge["Canonical learn/bridges.json record"]
    Kind -->|Area| Area["Generated district plus learn/about.json"]
    Kind -->|Region| Region["learn/regions.json\nnot pending/core"]

    Curate --> Pending["learn/pending.json"]
    Street --> Pending
    Bridge --> Pending
    Area --> Pending
    Pending --> AllQuiz["quiz-all.json and editorial preview"]
    Pending --> Join["join.mjs preview and scheduled promotion"]
    Join --> Canonical["Landmark moved to places/places.json"]
    Join --> Core["Name added to core plus since date"]
    Canonical --> Normal["Normal quiz on or after since"]
    Core --> Normal
    Normal --> Played["learn/played.json locks historical set IDs"]
    Region --> AllQuiz
```

## Before editing

1. Confirm the selected city and source paths under `cities/<id>/`.
2. Decide the exact canonical display name. Names are identity across core and pending sections (`scripts/lib/city-source-content.mts`).
3. Check for collisions in `learn/core.json`, `learn/pending.json`, and the corresponding canonical source.
4. Check generated prerequisites: districts for areas/regions, street index and basemap for streets, and usable coordinates/OSM/district/branches for places and bridges.
5. Keep research metadata out of production records unless the current schema deliberately retains it.
6. Never edit `build/<id>/` or `.cache/<id>/` as source.

## Add a landmark or place

### 1. Research and resolve

Add a lead to `cities/<id>/places/discovery-landmarks.json` or a reviewed file under `places/research/`. If geocoding is useful:

```sh
node scripts/resolve-landmarks.mjs --city <id>
node scripts/resolve-landmarks.mjs --city <id> --refresh
```

Inspect coordinates and the resolved OSM object manually. Resolver output such as `_resolved` is research/editorial state; resolving a candidate never makes a pending landmark promotion-ready (`scripts/resolve-landmarks.mjs`).

For Malmö only, the external-source collector can regenerate the longlist:

```sh
node scripts/places-collect.mjs --city malmo
node scripts/places-collect.mjs --city malmo --refresh
node scripts/places-collect.mjs --city malmo --report
```

**Malmö-only:** `scripts/places-collect.mjs` rejects every other city before operational imports because its sources, caches, URLs, and assumptions are Malmö-specific. `--report` additionally writes ignored `cities/malmo/places/longlist.md`; normal runs write the consumed `longlist.json` (`scripts/places-collect.mjs`, `test/editorial-command-guards.test.mjs`).

### 2. Curate a pending record

Add a complete record to `cities/<id>/learn/pending.json` under `landmarks`. A typical record is:

```json
{
  "name": "Example",
  "category": "park",
  "osm": ["way/123"],
  "lat": 55.0,
  "lon": 13.0,
  "description": "A short factual description.",
  "source": "https://example.invalid/source",
  "verified": false
}
```

Requirements come from `src/types/data.ts`, `scripts/lib/city-source-content.mts`, and `scripts/lib/quiz/places.mts`:

- globally unique name across pending sections and not already core;
- supported category from `scripts/lib/place-categories.mts`;
- an `osm` array for canonical place form, even when empty;
- paired finite `lat`/`lon`, two or more `branches`, a valid generated `district`, or usable generated OSM shape;
- factual description and source or a deliberate source fallback in `learn/sources.json`;
- optional current metadata such as `why`, `apart`, `asked`, or `changes`; keep `verified: false` until committed evidence passes the controlled `check` and `apply` transition below.

A pending landmark must not also exist in `places/places.json`. Promotion performs that move.

### 3. Build and inspect

```sh
node scripts/build-quiz.mjs --city <id>
node scripts/build-quiz.mjs --city <id> --all
```

The pending record must be absent from `build/<id>/data/quiz.json` and present in `build/<id>/data/quiz-all.json`. Use the builder locally after preparation when visual inspection is needed:

```sh
node scripts/prepare.mjs --city <id>
node scripts/serve.mjs --city <id>
```

Keep a pending landmark at `verified: false` while completing all of the following review work:

- an authoritative identity source still directly identifies the landmark;
- the configured OSM objects represent the intended feature;
- the representative coordinate or geometry is correctly placed within the finalized city coverage;
- the name and category are not confused with adjacent or similarly named features;
- the selected-city all-content preview has been inspected on that city's map at useful zooms;
- description, source and provenance review is complete, with durable evidence recorded by the city editorial workflow.

Description merge, description fact-checking, landmark resolution and `join.mjs` do not authorize verification. Fact-checking a pending landmark resets the flag to `false` because changed prose or source invalidates prior readiness. After the complete review, commit the evidence and use `verify-review-evidence.mjs check` followed by `verify-review-evidence.mjs apply`; do not edit the flag manually. Identity, OSM and coordinate review may proceed before a usable selected-city map preview exists, but the flag remains `false` until the controlled apply succeeds.

#### Local landmark review and evidence

Use the dedicated review server after building an isolated unreleased preview workspace. It binds only to `127.0.0.1`, accepts only GET/HEAD requests, and serves a purpose-built review payload plus the preview's local map assets. The browser never receives `city.json`, `learn/pending.json`, or the provenance ledger directly.

```sh
npm run review:landmarks -- --city lund \
  --workspace /absolute/path/to/preview/workspace \
  --start 1 --limit 10
```

The default batch is `--start 1 --limit 10`. For each record, inspect the identity source, OSM object, representative location, name/category, selected-city preview placement, description/provenance, and attribution. Choose approve, reject, or needs-investigation. Approval requires all seven checks. Reject and needs-investigation require a note and at least one failed check. The download remains disabled until the reviewer, date, and every record are valid.

The style source bounds are **preview coverage evidence only**: they prove that the selected points and geometries fit inside the exact local map being reviewed. They do not independently approve or redefine product coverage. The reviewed city `bbox.json` is a pinned review input: its SHA-256 is included in every payload and evidence export, the preview style bounds must match it exactly, and changing the bbox makes an older preview fail closed until a new isolated preview is built.

Draft state is stored only in digest-keyed `localStorage`; it is not durable evidence. Download the completed JSON, then validate it read-only against the same current bbox, pending/provenance bytes and preview artifacts:

```sh
node scripts/landmark-review.mjs validate \
  --city lund \
  --workspace /absolute/path/to/preview/workspace \
  --file /path/to/downloaded-evidence.json \
  --start 1 --limit 10
```

Validation does not write city data. It prints the proposed city-owned destination under `cities/lund/editorial/landmark-review-evidence/`; move an accepted file there only in a separate reviewed editorial change and commit those exact bytes. Evidence cannot contain a `verified` key. Only the controlled verification `apply` command below may change the flag after the complete current committed evidence is accepted.

### Area and street evidence review

Build the isolated unreleased preview first. The build writes the unchanged landmark-compatible .lundodle-unreleased-preview.json marker and a separate .lundodle-content-review.json manifest. Only after every build and validation stage succeeds, it atomically writes a controller-owned attestation under the Git common directory at .git/lundodle-content-review-attestations. The deterministic attestation key binds the canonical workspace path, city and `controllerRevision`; its exact schema also binds the workspace directory identity, exact manifest SHA-256, every artifact path/hash, map size and fixed-size chunk hashes. A failed or interrupted build cannot publish a new attestation, stale attestations are removed before rebuilding, and replacing the workspace directory invalidates the directory identity. The content-review manifest pins `controllerRevision`, city and absolute workspace identity plus SHA-256 hashes for `quiz-all.json`, the served style and map, `districts.geojson`, and `.cache/<city>/streets.json`. Area and street review fails closed if any tracked city source differs from `controllerRevision`, if the workspace identity differs, if the manifest lacks the controller-owned attestation, or if any generated preview artifact changed after attestation. Generated district and street assets are read only from the isolated workspace, never from the controller checkout.

The content-review server retains the authenticated style bytes in memory and opens the authenticated PMTiles file once. It verifies every requested PMTiles chunk against the controller attestation before sending bytes, including full and Range responses. Path replacement therefore continues to serve only the retained authenticated bytes, while in-place map mutation fails closed. Landmark review keeps its existing version-1 server behavior.

Serve one evidence batch on loopback only:

```sh
npm run review:content -- --kind area --city lund --workspace /absolute/path/to/preview/workspace --start 1 --limit 10
npm run review:content -- --kind street --city lund --workspace /absolute/path/to/preview/workspace --start 1 --limit 10
```

Download the completed evidence JSON and validate it against the same revision-built workspace:

```sh
node scripts/content-review.mjs validate --kind area --city lund --workspace /absolute/path/to/preview/workspace --file /path/to/area-evidence.json --start 1 --limit 10
node scripts/content-review.mjs validate --kind street --city lund --workspace /absolute/path/to/preview/workspace --file /path/to/street-evidence.json --start 1 --limit 10
```

This is an evidence-only workflow. Serve and validate are read-only: they do not promote pending content, set `verified`, rewrite provenance, install evidence, or alter source/generated files. Validation only prints the proposed `area-review-evidence` or `street-review-evidence` destination. Commit accepted evidence, then use the controlled `check` and `apply` transition; promotion remains separate.

### Convert complete evidence into verification flags

After the complete landmark, area and street evidence files are committed, use one command to verify the durable evidence against the current city sources. `check` is read-only and reports deterministic counts, evidence digests, marker revisions and planned files:

```sh
node scripts/verify-review-evidence.mjs check --city lund \
  --landmarks cities/lund/editorial/landmark-review-evidence/2026-12-17-batch-1-49.json \
  --areas cities/lund/editorial/area-review-evidence/2026-12-17-batch-1-25-refresh-37162e7.json \
  --streets cities/lund/editorial/street-review-evidence/2026-12-17-batch-1-72.json
```

Run the same complete selection with `apply` only after reviewing the check output:

```sh
node scripts/verify-review-evidence.mjs apply --city lund \
  --landmarks cities/lund/editorial/landmark-review-evidence/2026-12-17-batch-1-49.json \
  --areas cities/lund/editorial/area-review-evidence/2026-12-17-batch-1-25-refresh-37162e7.json \
  --streets cities/lund/editorial/street-review-evidence/2026-12-17-batch-1-72.json
```

Supply evidence for all and only the currently nonempty supported pending kinds because all selected evidence binds the same pre-write `pending.json`; omit evidence options for empty kinds. An all-empty city passes `check` without evidence or writes, while `apply` fails explicitly before mutation. The command accepts only symlink-free evidence tracked at `HEAD` with worktree bytes equal to the committed blob. It requires complete ordered version-1 approvals, exact coverage bounds, current false selected flags, exact current input hashes, and an ancestor marker revision whose bound source blobs are byte-identical to the current pre-write files. `apply` atomically changes only the selected pending landmark, canonical area and canonical street `verified` booleans while preserving unrelated verified records; it does not change pending membership, join core content, move landmarks, build assets, replay a preview, access the network, or resolve licensing.

`apply` is the sole documented path from `verified: false` and committed evidence to `verified: true` for landmarks, areas and streets. Evidence verification remains separate from `join.mjs`, promotion and scheduling, public map or application publication, licensing and redistribution approval, release enrollment, Candidate/Deploy workflows and live deployment. A successful `apply` means only that the committed manual evidence currently authorizes the verification flags.

### 4. Preview and promote

```sh
node scripts/join.mjs landmarks --city <id> --dry
node scripts/join.mjs landmarks --city <id> --on YYYY-MM-DD
```

Use `--names "Name A, Name B"` to select specific pending entries. `join.mjs` pins history through today, requires each selected landmark to have a nonempty description and `verified: true`, verifies lead time, creates temporary before/after quizzes, proves every pinned day and every day before the join date is unchanged, and transactionally writes city files (`scripts/join.mjs`, `scripts/lib/join.mts`, `scripts/lib/rebuild.mts`). For landmarks it:

1. removes the complete record from `pending.landmarks`;
2. writes it into `places/places.json`;
3. adds the name to `core.landmarks`;
4. adds the selected date under `core.since`;
5. extends `learn/played.json` without rewriting old locks.

Landmark geometry is a heavy dev-assets input, so publish the exact new city map release before expecting CI preparation to pass.

## Add a street

1. Confirm the exact OSM street name exists in `.cache/<id>/streets.json` and the selected basemap.
2. Add a canonical record to `cities/<id>/learn/streets.json`:

   ```json
   {
     "name": "Examplegatan",
     "near": [13.0, 55.0],
     "description": "A short factual description.",
     "source": "https://example.invalid/source",
     "verified": false
   }
   ```

   `near` is optional and resolves same-name clusters when the generated street index cannot choose uniquely (`scripts/lib/quiz/streets.mts`).
3. Add the exact name to `learn/pending.json` under `streets`, complete the street evidence review, and retain the accepted committed evidence while the flag remains `false`.
4. Build both quiz forms:

   ```sh
   node scripts/build-quiz.mjs --city <id>
   node scripts/build-quiz.mjs --city <id> --all
   ```

   Generation rejects a missing street index entry, unresolved ambiguity, or missing basemap geometry.
5. Run the controlled verification gate before previewing promotion:

   ```sh
   node scripts/verify-review-evidence.mjs check --city <id> --streets cities/<id>/editorial/street-review-evidence/<file>.json
   node scripts/verify-review-evidence.mjs apply --city <id> --streets cities/<id>/editorial/street-review-evidence/<file>.json
   ```

   Include the corresponding evidence options for every other nonempty supported pending kind. Then preview and promote separately:

   ```sh
   node scripts/join.mjs streets --city <id> --dry
   node scripts/join.mjs streets --city <id> --on YYYY-MM-DD
   ```

`join.mjs` requires a description and the flag produced by the controlled evidence apply for streets. Editing `learn/streets.json` alone is not directly part of the current dev-assets fingerprint, but changed OSM inputs or regenerated basemap/street-index artifacts require a new map release.

## Add a bridge

1. Add a canonical record to `cities/<id>/learn/bridges.json` with a unique name and finite `lat` and `lon`. Include OSM IDs when generated shape geometry is available, plus factual description/source and `verified: true`.
2. Add its exact name to `learn/pending.json` under `bridges`.
3. If OSM geometry or bridge shape inputs changed, regenerate shapes:

   ```sh
   node scripts/build-shapes.mjs --city <id>
   ```

4. Build both quiz forms.
5. Preview and promote:

   ```sh
   node scripts/join.mjs bridges --city <id> --dry
   node scripts/join.mjs bridges --city <id> --on YYYY-MM-DD
   ```

Bridges are included in `scripts/lib/dev-assets.mts` through the exact geometry projection in `scripts/lib/map-geometry.mts`, so geometry-affecting bridge changes require the matching map/dev-assets release.

## Add an area

Areas come from generated district polygons, not from hand-authored geometry.

1. Confirm the exact district name exists in `build/<id>/data/districts.geojson`, produced from OSM `admin_level=10` features by `scripts/build-districts.mjs`.
2. Add its description to `cities/<id>/learn/about.json`:

   ```json
   {
     "areas": {
       "Example district": {
         "text": "A short factual description.",
         "source": "https://example.invalid/source",
         "verified": false
       }
     }
   }
   ```

3. Add the exact name to `learn/pending.json` under `areas`, complete the area evidence review, and retain the accepted committed evidence while the flag remains `false`.
4. Build both quiz forms to validate the reference and polygon.
5. Run the controlled verification gate before previewing promotion:

   ```sh
   node scripts/verify-review-evidence.mjs check --city <id> --areas cities/<id>/editorial/area-review-evidence/<file>.json
   node scripts/verify-review-evidence.mjs apply --city <id> --areas cities/<id>/editorial/area-review-evidence/<file>.json
   ```

   Include the corresponding evidence options for every other nonempty supported pending kind. Then preview and promote separately:

   ```sh
   node scripts/join.mjs areas --city <id> --dry
   node scripts/join.mjs areas --city <id> --on YYYY-MM-DD
   ```

`join.mjs` requires an area description and the flag produced by the controlled evidence apply (`scripts/lib/join.mts`). If the district source or generated polygon changes, publish new map dev-assets.

## Add or change a region

Regions are named groups of generated district polygons. They are neither pending nor core questions (`scripts/lib/quiz/areas.mts`).

1. Add a stable display name under `cities/<id>/learn/regions.json`.
2. List one or more exact generated district names; members must be unique and nonblank.
3. Confirm every member exists in `build/<id>/data/districts.geojson`.
4. Rebuild both normal and all-content quiz data and inspect relevant multi-branch place questions:

   ```sh
   node scripts/build-quiz.mjs --city <id>
   node scripts/build-quiz.mjs --city <id> --all
   ```

At quiz-build time, region polygons are dissolved. `scripts/lib/quiz/places.mts` associates useful region subsets with multi-branch places when a region contains one to three branches.

Changing a region used by an existing core multi-branch landmark can change the normal question's prompt or geographic scope without changing its `setId`, because the set ID follows ordered target names rather than the complete question shape. For a released city, an ordinary undated region edit is therefore unsafe unless exact normal question equivalence is proved for every locked day or a date-scoped compatibility mechanism exists. The simpler edit-and-rebuild procedure is suitable for an unreleased city, or for regions unused by core landmarks.

## Add or revise descriptions

Descriptions may be edited directly when the facts and sources are already reviewed. The automated facts source is currently Malmö-only:

```sh
node scripts/facts-collect.mjs --city malmo
node scripts/facts-collect.mjs --city malmo --only "Name A,Name B"
```

**Malmö-only:** `facts-collect.mjs` rejects other cities before operational imports and depends on Malmö-specific caches and external sources. Do not enable it for another city by copying Malmö caches (`scripts/facts-collect.mjs`, `test/editorial-command-guards.test.mjs`).

The downstream checking/merge tools are city-scoped, but require the corresponding city-owned working directories under `places/facts/`, `places/descriptions/`, or `places/factcheck/`:

```sh
node scripts/descriptions-check.mjs --city <id>
node scripts/descriptions-factcheck.mjs --city <id>
node scripts/descriptions-merge.mjs --city <id>
```

- `descriptions-check.mjs` checks claims against collected snippets, length, wording, and unsupported assertions, then writes companion check-result JSON files.
- Editorial fact-check verdict files determine whether generated text is supported.
- `descriptions-merge.mjs` writes only descriptions that passed both automated and editorial checks into canonical/pending sources.
- `descriptions-factcheck.mjs` applies reviewed fact-check output and can remove or fix descriptions.

After merging, inspect every source diff. Description merge does not establish promotion readiness or set verification automatically. Landmarks, areas and streets remain false until their complete committed evidence passes the controlled check/apply gate; bridges retain their separate workflow.

## Handmade days

Handmade days are capability-gated by `city.json.features.handmadeDays` (`scripts/handmade.mjs`). The remote command is currently **effectively Malmö-only** because its Wrangler D1 query still names the legacy Malmö database `malmodle`. Do not enable `handmadeDays` for another city until that remote identity is generalized.

Malmö commands:

```sh
node scripts/handmade.mjs review --city malmo
node scripts/serve.mjs --city malmo
node scripts/handmade.mjs take <id> --city malmo
node scripts/handmade.mjs take <id>@YYYY-MM-DD --city malmo
node scripts/handmade.mjs take all --city malmo
node scripts/handmade.mjs decline <id> --city malmo
```

For a local database, add `--db <file>`.

`review` rebuilds normal and all-content quiz data, reads submissions, excludes already accepted/declined IDs, checks whether every target is in the game, schedules eligible days, and writes `build/malmo/review.json` for `/dev/review.html`. Missing content must first enter pending and pass `join.mjs`.

`takes` validate ten slots, question types, seeds, unique targets, core eligibility on the scheduled date, duplicate-day target sets, lead time, fit with nearby handmade days, and historical parity. A successful take transactionally updates `learn/days.json` and `learn/played.json`, then rebuilds both quiz files. `decline` updates only `learn/declined.json`; it does not delete the D1 submission (`scripts/handmade.mjs`, `scripts/lib/made.mts`).

## Promotion and history locks

```mermaid
sequenceDiagram
    participant E as Editor
    participant J as join.mjs or handmade.mjs
    participant B as Temporary quiz builds
    participant P as learn/played.json
    participant S as City source files

    E->>J: Select entries and future date
    J->>B: Build current quiz
    J->>P: Read locks and pin through today
    J->>B: Build proposed quiz with temporary source overrides
    J->>B: Compare every pinned set ID
    J->>B: Compare every day before effective date
    alt Any historical or early-day mismatch
        B-->>J: Reject
        J-->>E: No city files written
    else All comparisons safe
        J->>S: Transactionally publish source changes
        J->>P: Publish extended locks in same transaction
        J-->>E: Report rebuild, test, map-release, and deploy steps
    end
```

`learn/played.json` is append-only historical compatibility state. Use:

```sh
node scripts/played.mjs --city <id>
```

only with a currently built, city-matched `build/<id>/data/quiz.json`. The command extends locks through today; it must not truncate or rewrite old entries (`scripts/played.mjs`, `scripts/lib/played.mts`).

For every scheduling or gameplay-affecting change, run:

```sh
node scripts/check-dates.mjs --city <id> --base origin/main
node scripts/proof.mjs --city <id> --base origin/main
```

`check-dates.mjs` rejects dates that are too near release or inconsistent with the locked past. `proof.mjs` compares the generated game with the base revision when selected-city data is expected to be equivalent. A PR that deliberately changes gameplay uses the repository's review/label process rather than weakening proof checks.

## When a map dev-assets release is required

A new exact `dev-assets-<id>-<hash>` release is required when the selected city's consumed map inputs or map-pipeline code change. Current direct city inputs are (`scripts/lib/dev-assets.mts`):

- `city.json` fields used by the hash: city ID, locale, `map.minZoom`, and `map.maxZoom`;
- `bbox.json` geographic bounds;
- the consumption-exact `{name, osm, lat, lon}` projection from eligible records in `places/places.json` and `learn/bridges.json`;
- shared basemap/district/street/shape pipeline and transitive support code.

`scripts/lib/map-geometry.mts` defines eligibility before projection. Eligible places require non-empty `osm`. Eligible bridges require non-empty `osm` plus a present `lat`; the projection includes `lon` when the record has it. A release is required whenever a projected field changes or a record enters or leaves eligibility.

`outlineOnly: true` is a narrowly scoped place-geometry projection. It is valid only when the referenced generated shape is a Polygon or MultiPolygon. Quiz generation retains every outer ring and removes interior rings from the generated game geometry without changing the source OSM object, its identifier, or the generated shape cache. Use it only when the product intentionally needs the complete outer footprint; record the derivation in city provenance and review the resulting preview again.

Fields outside that projection do not affect dev-assets by themselves: `branches`, `district`, `outlineOnly`, dated `changes`, and prose are discarded, as are changes confined to records that remain ineligible (discarded records). `outlineOnly` is quiz-only geometry processing and requires no new release by itself because the generated source shape is unchanged. These fields can still affect quiz behavior and require the corresponding editorial/history checks.

Typical examples:

| Change | Release implication |
|---|---|
| Add/promote a landmark whose eligible `{name, osm, lat, lon}` projection is new or changed | New dev-assets release. |
| Change an eligible bridge's projected name, OSM IDs, latitude, or longitude | New dev-assets release. |
| Add or remove the non-empty OSM IDs that make a place eligible, or the non-empty OSM IDs/present latitude that make a bridge eligible | New dev-assets release because the record enters or leaves eligibility. |
| Change bbox, map zoom, basemap/street/district pipeline, or shape builder | New dev-assets release. |
| Change only `branches`, `district`, dated `changes`, description, source, verification, rationale, or another prose field | No new release from that field alone. |
| Change projected-looking fields only on a record that remains ineligible and discarded | No new release from that change alone. |
| Change a street editorial description only | No direct fingerprint change; regenerate/publish if actual street index or basemap inputs changed. |
| Change area description only | No direct fingerprint change; district geometry changes do require publication. |

Production publication is performed by `.github/workflows/map-data.yml`, not by committing `.cache/<id>/` or generated district output. CI fetches the exact fingerprint and fails if it is missing.

## Pre-PR checklist

- [ ] Every command used explicit `--city <id>`.
- [ ] The item is in the correct lifecycle file; discovery and longlist records are not treated as canonical.
- [ ] The exact canonical name is stable and has no core/pending/canonical collision.
- [ ] Category, coordinates, OSM IDs, district names, and street disambiguation were checked manually.
- [ ] Description and source are factual; required `verified` flags are set.
- [ ] Normal and all-content quiz builds succeed.
- [ ] Pending content appears only in the all-content quiz.
- [ ] `join.mjs ... --dry --city <id>` succeeds before promotion.
- [ ] The effective date has sufficient lead time.
- [ ] `check-dates.mjs` and `proof.mjs` pass for the intended change class.
- [ ] `learn/played.json` old entries are unchanged.
- [ ] A matching dev-assets release is available or will be produced for map-input changes.
- [ ] Focused source/editorial tests, `npx tsc --noEmit`, and `git diff --check` pass.
- [ ] Generated `build/<id>/`, `.cache/<id>/`, collector caches, and optional reports are not committed as source.

Useful focused tests include:

```sh
node --test test/city-content-contracts.test.mjs
node --test test/editorial-command-guards.test.mjs
node --test test/multi-city-conventions.test.mjs
node --test test/data.test.mjs test/release.test.mjs
```

Add `test/made.test.mjs test/handmade.test.mjs` for handmade-day changes and map/dev-assets tests for map-input changes.

## Post-merge checklist

- [ ] The Map data workflow has published the exact selected-city fingerprint when required.
- [ ] The push-triggered Candidate workflow completed for every released city.
- [ ] The city artifact was assembled from `build/<id>/site`.
- [ ] Deploy is scheduled early enough that browsers receive the new data before the `since` or handmade date.
- [ ] Manual Deploy from `main` completed for the selected city when the content must go live.
- [ ] Selected-city live tests and Watch checks pass.
- [ ] No old `played.json` set ID or already-played day changed.

See [CI and deployment](../operations/ci-and-deployment.md) for workflow behavior and [Adding a city](new-city.md) for city-level readiness.
