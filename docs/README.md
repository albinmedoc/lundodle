# Lundodle documentation

This directory describes the current multi-city application. Commands in current guides select a city explicitly with `--city <id>`; omitting the option still selects Malmö in some CLIs, but that is transitional compatibility rather than the documented workflow (`scripts/lib/args.mts`).

## Start here

- [Application architecture](architecture/overview.md) — components, trust boundaries, city identity, deterministic gameplay, browser/Worker behavior, and deployment context.
- [Build and runtime](architecture/current-build.md) — exact source-to-site assembly, browser startup, offline caches, result submission, and local commands.
- [City boundaries and profile contract](architecture/cities.md) — what belongs to shared code, a city profile, generated output, map dev-assets, and deployment configuration.
- [City data ownership](architecture/city-data.md) — authoritative source documents, editorial state, historical locks, and generated intermediates.

## Contributor guides

- [Adding and releasing content](guides/adding-content.md) — landmarks, streets, bridges, areas, regions, descriptions, handmade days, promotion, map releases, and history safety.
- [Adding a city](guides/new-city.md) — unreleased shell through content, maps, infrastructure, release enrollment, deployment, and monitoring.
- [CI and deployment](operations/ci-and-deployment.md) — Check, Candidate, Map data, Deploy, Watch, Cloudflare resources, and the Malmö-only Pages path.
- [Licensing and provenance](governance/licensing-and-provenance.md) — unresolved code licensing, third-party notices, Lund source review, and the public-release gate.

## Document status

Files under `docs/` describe the application as it exists now. Files under `plans/` preserve design rationale and historical decisions; paths and commands in a plan may describe an earlier implementation and are not operational instructions. Source code, workflow YAML, and executable tests remain authoritative when documentation and implementation disagree.
