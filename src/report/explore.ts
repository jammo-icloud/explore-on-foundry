/**
 * "Open in Explore" under a report's map: an address, and what to ask there. Explore is an agent inside Microsoft 365
 * Copilot with no page of its own, and Microsoft documents no link that opens an agent with a question filled in
 * (looked for 2026-12-31). So the report says what to ask. The address holds no place, name or token.
 */
import type { Location } from '../lib/ontology';
import { haversineKm } from '../lib/usgs';

export const COPILOT = 'https://m365.cloud.microsoft/chat';
/** An install can give its own agent's address (EXPLORE_URL). Anything but a plain https address is ignored. */
export function exploreUrl(set = process.env.EXPLORE_URL): string {
  try { const u = new URL(set ?? ''); return u.protocol === 'https:' && !u.username && !u.password && u.href.length <= 2000 ? u.href : COPILOT; } catch { return COPILOT; }
}

export interface Open { url: string; ask: string }
export const OPEN = 'Open in Explore';
export const openText = (o: Open) => ` for the live map, with your own sign-in. Pick Explore, then ask: “${o.ask}”`;

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
/** What show_map can draw: 25 named wells, 100 km, 24 months. Only ids and numbers go in, never a name from a file. */
export function mapRequest(places: Location[], now: Date): string {
  const files = places.some((p) => 'location_status' in p.properties), rest = places.filter((p) => !('location_status' in p.properties));
  if (!rest.length) return 'Show the wells in the subsurface files on a map';
  const wells = rest.filter((p) => p.kind === 'well').map((p) => p.id).slice(0, 25), quakes = rest.filter((p) => p.kind === 'earthquake');
  const well = wells.length ? `${wells.length === 1 ? 'well' : 'wells'} ${list(wells)}` : '', then = files ? '. Then show the wells in the subsurface files on another map' : '';
  if (!quakes.length) return `Show ${well} on a map${then}`;
  const mid = (i: 0 | 1) => { const v = rest.map((p) => p.geometry.coordinates[i]); return (Math.min(...v) + Math.max(...v)) / 2; }, lon = mid(0), lat = mid(1);
  const km = Math.min(100, Math.ceil(Math.max(...rest.map((p) => haversineKm(lat, lon, p.geometry.coordinates[1], p.geometry.coordinates[0])))) + 1);
  const from = new Date(Math.min(...quakes.map((q) => Date.parse(q.time ?? now.toISOString())))), months = Math.max(1, Math.min(24, (now.getUTCFullYear() - from.getUTCFullYear()) * 12 + now.getUTCMonth() - from.getUTCMonth() + 1));
  const least = Math.max(0, Math.floor(Math.min(...quakes.map((q) => Number(q.properties.magnitude ?? 0))) * 10) / 10).toFixed(1);
  return `Show ${well ? `${well}, and ` : ''}earthquakes of M${least} and up within ${km} km of ${lat.toFixed(3)}, ${lon.toFixed(3)} over the last ${months} months, on a map${then}`;
}
