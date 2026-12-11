const OSM_ID = /^(node|way|relation)\/\d+$/;
export const isOsmId = (value: unknown): value is string => typeof value === 'string' && OSM_ID.test(value);
