# Licensing and provenance

## Current status

Lundodle does not currently have a repository-level open-source license. On 2026-12-20 the project owner confirmed that MalmöDLE author Oskar Damkjær has given explicit permission to use the shared code and deploy the Malmö and Lund editions publicly. That deployment permission does not by itself place the repository under an open-source license.

Until the relevant rights holders have agreed on a repository license:

- the repository must not be described as open source;
- no `LICENSE`, `COPYING`, or package license field may be added by assumption;
- external contributions must not be solicited under an implied license;
- redistribution beyond the explicitly authorized public deployments must not be inferred.

If an open-source license is later agreed, record it in a repository-level license file, update package metadata and contributor guidance, and preserve any attribution or notice requirements.

## Third-party code and assets

Dependency pinning does not replace license review. Before a public release, maintain a reviewable inventory for fetched or bundled third-party material, including MapLibre GL, PMTiles, glyphs, sprites, map styles, OpenMapTiles-derived material, OpenStreetMap data, and any other generated release input.

For each dependency or asset family, record:

- project or dataset name;
- source and version or immutable revision;
- access or fetch date;
- applicable license and attribution text;
- license or reuse review status: confirmed, unresolved, or release-blocking;
- whether the repository redistributes it or only fetches it during a build;
- where the required attribution is displayed or distributed.

The application already displays map attribution, but that does not by itself establish the license status of every fetched build asset.

## Lund editorial provenance

Lund research is review material, not production content. Lund research must not be imported automatically into `cities/lund/` or generated output.

For every candidate promoted into production, the review record must record the source, access date, license or reuse status, and the editor's decision. Keep citations and research notes outside the runtime schema unless a production field explicitly owns them.

Editorial rules:

- use sources to verify facts, names, locations, and classification;
- do not copy source prose into descriptions;
- write original Swedish descriptions and review them for close paraphrase;
- do not copy images, map extracts, database records, or structured datasets unless their license permits the intended use and attribution is preserved;
- strip research-only metadata before creating production records;
- keep ambiguous, disputed, historical, or coordinate-sensitive candidates in review until resolved;
- preserve source-specific attribution where the governing data license requires it.

A publicly visible fact is not the same as permission to reproduce a source's wording, image, database selection, or arrangement.

## Release gate

For each public city release:

1. Confirm permission for the intended deployment with the relevant rights holders. This is confirmed for the Malmö and Lund editions.
2. Do not describe the repository as open source or add a repository license unless a specific license is separately agreed.
3. Keep third-party code, assets, maps, and datasets pinned to reviewable sources and preserve their required notices and attribution.
4. Review every promoted city record for provenance and original wording.
5. Verify that generated artifacts retain all required attribution.
6. Re-run the normal city, build, browser, map, and deployment gates.

This policy documents the repository's current fail-closed position; it is not a substitute for legal advice.
