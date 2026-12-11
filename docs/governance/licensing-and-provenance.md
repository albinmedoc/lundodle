# Licensing and provenance

## Current status

Lundodle does not currently have a repository license. The codebase includes work originating with MalmöDLE author Oskar Damkjær as well as later Lundodle changes, but explicit permission to publish the combined repository under a specific open-source license has not yet been confirmed.

Until the relevant rights holders have agreed on a license:

- the repository must not be described as open source;
- no `LICENSE`, `COPYING`, or package license field may be added by assumption;
- external contributions must not be solicited under an implied license;
- public redistribution and a public Lund launch must wait for the licensing decision.

When permission is confirmed, record the agreed license in a repository-level license file, update package metadata and contributor guidance, and preserve any attribution or notice requirements.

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

Before Lund can be publicly released:

1. Confirm the code license with the relevant rights holders.
2. Add the agreed repository license and required notices.
3. Complete the third-party code, asset, map, and dataset inventory.
4. Review every promoted Lund record for provenance and original wording.
5. Verify that generated artifacts retain all required attribution.
6. Re-run the normal city, build, browser, map, and deployment gates.

This policy documents the repository's current fail-closed position; it is not a substitute for legal advice.
