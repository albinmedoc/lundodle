type GeometrySource = Record<string, unknown> & {
  osm?: unknown[] | null,
  lat?: unknown,
};

export type MapGeometry = {
  name?: unknown,
  osm?: unknown[] | null,
  lat?: unknown,
  lon?: unknown,
};

const FIELDS = ['name', 'osm', 'lat', 'lon'] as const;

function project(value: GeometrySource): MapGeometry {
  return Object.fromEntries(FIELDS.filter((field) => Object.hasOwn(value, field)).map((field) => [field, value[field]]));
}

export function projectMapGeometry(value: { places: GeometrySource[], bridges: GeometrySource[] }): { places: MapGeometry[], bridges: MapGeometry[] } {
  return {
    places: value.places.filter((place) => Boolean((place.osm as unknown[]).length)).map(project),
    bridges: value.bridges.filter((bridge) => Boolean(bridge.osm?.length && bridge.lat != null)).map(project),
  };
}
