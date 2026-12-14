export type GameCityConfig = {
  id: string;
  productName: string;
  seedNamespace: string;
  dates: {
    epoch: string;
    launch: string;
    spaced: string;
  };
};

export type StorageIdentity = Pick<RuntimeCityConfig, 'id' | 'storageNamespace'>;

export type RuntimeCityConfig = GameCityConfig & {
  cityName: string;
  domain: string;
  repository: string;
  storageNamespace: string;
};

export type CityConfig = RuntimeCityConfig & {
  cityName: string;
  locale: string;
  ogImageAlt: string;
  map: {
    minZoom: number;
    maxZoom: number;
    builderCenter: [number, number];
  };
  features: {
    handmadeDays: boolean;
  };
};
