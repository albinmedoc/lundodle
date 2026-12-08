export type CityConfig = {
  id: string;
  productName: string;
  cityName: string;
  domain: string;
  repository: string;
  locale: string;
  seedNamespace: string;
  ogImageAlt: string;
  dates: {
    epoch: string;
    launch: string;
    spaced: string;
  };
  map: {
    file: string;
    minZoom: number;
    maxZoom: number;
  };
  features: {
    handmadeDays: boolean;
  };
};
