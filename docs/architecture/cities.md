# City architecture and onboarding

The shared engine lives in `app/`, `worker/`, `bygg/`, `scripts/`, and `types/`. A city owns configuration, editorial data, branding, and deployment configuration under `cities/<city>/`. Shared production code must not contain city names, domains, repository names, or other city identity except for a narrowly documented compatibility or migration case.

`cities/released.json` is the authoritative list used by CI, candidate builds, watches, and deployment selection. Creating a profile does not release it. Add the ID to that file only after every step below is complete.

## Add a city

Use a lowercase ID made of ASCII letters and digits separated by single hyphens, for example `uppsala` or `vastra-staden`. The ID must be unique, must equal the directory name, and becomes a path segment in `cities/<id>`, `build/<id>`, and `.cache/<id>`.

1. Create `cities/<id>/city.json` with exactly the same fields and nested shape as the existing profiles:

   - `id`: the directory name.
   - `productName`: the public game name.
   - `cityName`: the city label used in shared copy and searches.
   - `domain`: the production hostname without a scheme or path.
   - `repository`: the GitHub `owner/name` used for report links.
   - `storageNamespace`: a unique safe identifier for browser storage and caches.
   - `locale`: a canonical language tag.
   - `seedNamespace`: a unique safe identifier for deterministic schedules.
   - `ogImageAlt`: alternative text for the generated social image.
   - `dates.epoch`, `dates.launch`, and `dates.spaced`: valid `YYYY-MM-DD` dates in that order.
   - `map.minZoom` and `map.maxZoom`: the authoritative integer map zoom range, from 0 to 24.
   - `features.handmadeDays`: whether submitted handmade days are enabled.

2. Add the city's geographic and editorial source data. The required roots are:

   - `cities/<id>/bbox.json`
   - `cities/<id>/learn/`
   - `cities/<id>/places/`
   - `cities/<id>/landmarks/`

   `bbox.json` contains exactly `name`, `description`, and geographic `bbox` bounds; zoom belongs only in `city.json`. Follow the schemas of the corresponding existing files. Do not add root-level fallbacks, copies, or symlinks. Scripts must access these files through `cityContext`, `readCityJson`, `readCityText`, or the other city-scoped I/O helpers in `scripts/lib/city.mts`.

3. Add `cities/<id>/assets/brand.json`. Generate and validate the icons, manifest, and social image with:

   ```sh
   node scripts/build-icons.mjs --city <id>
   ```

4. Add `cities/<id>/wrangler.jsonc`. It must point its asset directory at `../../build/<id>/site` and use city-owned, unique Worker, D1, R2, route, and live-data identities. Never copy another city's remote resource names or IDs.

5. Generate the map assets for the selected city. The map-data pipeline runs these city-scoped commands and publishes the matching dev-assets archive:

   ```sh
   scripts/build-basemap.sh --city <id>
   node scripts/build-districts.mjs --city <id>
   node scripts/build-streets.mjs --city <id>
   node scripts/build-shapes.mjs --city <id>
   node scripts/build-quiz.mjs --city <id>
   node scripts/archive-dev-assets.mjs --city <id>
   ```

   Use the Map data workflow for the branch when a published dev-assets release is required. Do not reuse another city's archive or cache directory.

6. Prepare, build, and serve the city explicitly:

   ```sh
   node scripts/prepare.mjs --city <id>
   node scripts/build.mjs --city <id>
   node scripts/serve.mjs --city <id>
   ```

   Generated files must remain under `build/<id>/` and `.cache/<id>/`. The internal map filename is always `.cache/<id>/map.pmtiles`, and every assembled site and browser serves or fetches it at `/map.pmtiles`; this URL is not profile configuration. Browser code receives validated runtime city metadata from generated quiz and HTML artifacts; it must never fetch or import `city.json` at runtime.

7. Verify the profile before release:

   ```sh
   node --test test/multi-city-conventions.test.mjs test/conventions.test.mjs
   npx tsc --noEmit
   git diff --check
   ```

   Also run the focused map, branding, build-path, city-I/O, deployment, browser, and workflow tests affected by the new profile. Browser prerequisites must be generated and browser tests must complete without skips.

8. Release the city by adding its ID once to `cities/released.json`. Run the checks again. CI will then include it in released-city matrices, and deployment will require its city-owned Wrangler configuration and built `build/<id>/site` artifact.

## Boundaries enforced by tests

`test/multi-city-conventions.test.mjs` rejects undeclared city identity in tracked shared production code, profiles that diverge in shape or fail the authoritative `cityContext` validator, unsafe or duplicate IDs, direct unscoped `build/` or `.cache/` paths, direct city-source paths outside the central I/O and documented orchestration boundaries, cross-city reads, incomplete released profiles, unknown HTML template keys, and UI copy that bypasses `app/text/sv.mts`.

The UI boundary parses tracked `app/` JavaScript and TypeScript modules and traces local literal, template, conditional, logical, concatenated, and unambiguous variable expressions into `textContent`, `innerText`, `innerHTML`, `ariaLabel`, `aria-label` or `title` attributes, text-node and adjacent-HTML creation, DOM text insertion, and the shared `make` helper. It is intentionally bounded local analysis rather than whole-program dataflow: catalog values, function parameters, imported values, and runtime content are not treated as direct literals.

Identity aliases include accent-folded and legacy spellings such as `Malmo`, `Malmodle`, and `malmoemaps`. Generic request and style metadata use selected profile values or the neutral Lundodle identity. Remaining exact exceptions are limited to byte-compatible Malmö browser/service-worker keys, the transitional CLI and history migration, the legacy production D1 name, and explicit Malmö-only editorial sources. Generated-path exceptions are limited to the central city resolver, release/deployment discovery, and map source-manifest orchestration. Every exception records a reason and an exact required occurrence count; duplicate, changed, or deleted lines fail the convention test.
