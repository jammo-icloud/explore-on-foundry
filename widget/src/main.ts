/** One page for each engine: the build points #engine at the chosen renderer (vite.config.ts). Leaflet is always here too. */
import chosen from '#engine';
import type { MapView } from '../../src/lib/map';
import { sceneOf } from '../../src/map/scene';
import { azureBasemap, renewing } from './core/basemap';
import { page, type Meshes, type Pictures } from './core/page';
import { mcpHost } from './hosts/mcp';
import leaflet from './renderers/leaflet';

const p = page([...new Set([chosen, leaflet])]);
p.theme('light');
if (window.parent !== window) void mcpHost(p);
// For our own checks: draw a MapView handed over directly.
Object.assign(window, { exploreMap: p, renderMapView: (v: MapView, pictures?: Pictures, meshes?: Meshes) => p.show(sceneOf(v), v.maps && azureBasemap(v.maps, async () => null), v.engine_access ? renewing(v.engine_access, async () => null) : null, undefined, pictures, meshes) });
