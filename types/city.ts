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

export type CityConfig = GameCityConfig & {
  cityName: string;
  domain: string;
  repository: string;
  locale: string;
  ogImageAlt: string;
  map: {
    file: string;
    minZoom: number;
    maxZoom: number;
  };
  features: {
    handmadeDays: boolean;
  };
};
