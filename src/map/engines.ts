/** The engines an install can choose (setting MAP_ENGINE), and what each page may connect to. Leaflet is in every page, as the fallback. */
export type Engine = 'leaflet' | 'mapbox' | 'cesium';
const AZURE = 'https://atlas.microsoft.com';
export const ENGINES: Record<Engine, { file: string; connect: string[]; /** It draws depth. */ deep: boolean; /** It brings its own background map. */ own: boolean }> = {
  leaflet: { file: 'map.html', connect: [AZURE], deep: false, own: false },
  mapbox: { file: 'map-mapbox.html', connect: [AZURE, 'https://api.mapbox.com', 'https://events.mapbox.com', 'https://*.tiles.mapbox.com'], deep: false, own: true },
  cesium: { file: 'map-cesium.html', connect: [AZURE], deep: true, own: false },
};
export const engineOf = (name: string | undefined): Engine => (name && name in ENGINES ? (name as Engine) : 'leaflet');
