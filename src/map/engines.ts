/** The engines an install can choose (setting MAP_ENGINE), and what each page may connect to. Leaflet is in every page, as the fallback. */
export type Engine = 'leaflet' | 'mapbox' | 'cesium';
const AZURE = 'https://atlas.microsoft.com';
export const ENGINES: Record<Engine, { file: string; connect: string[] }> = {
  leaflet: { file: 'map.html', connect: [AZURE] },
  mapbox: { file: 'map-mapbox.html', connect: [AZURE, 'https://api.mapbox.com', 'https://events.mapbox.com', 'https://*.tiles.mapbox.com'] },
  cesium: { file: 'map-cesium.html', connect: [AZURE] },
};
export const engineOf = (name: string | undefined): Engine => (name && name in ENGINES ? (name as Engine) : 'leaflet');
