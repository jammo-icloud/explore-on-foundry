import { monthStart } from './ontology';
import { InputError, searchEarthquakes, type LoadCatalog } from './usgs';
import { getWell } from './wells';

/**
 * search_earthquakes' entry point. With well_id, the centre is that well's own location, looked up here: asked about
 * SWD-087, the advisor once searched the basin's centre instead, 77 km away, and its count disagreed with the map's.
 * A well_id wins over any coordinates given with it. Nothing is filled in quietly: asked for 15 km, the advisor once left
 * the radius out, got the default 50, and reported that. `months` counts whole calendar months, as the map does.
 */
export async function searchQuakes(params: Record<string, unknown>, load?: LoadCatalog, now = new Date()) {
  const { well_id, months, ...rest } = params, p: Record<string, unknown> = rest; let around: string | undefined;
  if (well_id !== undefined && well_id !== '') {
    const w = getWell(well_id, []);
    for (const k of ['north', 'south', 'east', 'west']) delete p[k];
    p.latitude = w.latitude; p.longitude = w.longitude; around = `${w.well_id} (${w.latitude}, ${w.longitude})`;
  }
  if (months !== undefined && months !== '') {
    const m = Number(months); if (!Number.isInteger(m) || m < 1 || m > 24) throw new InputError('months must be a whole number, 1 to 24');
    p.days = (now.getTime() - Date.parse(`${monthStart(now, m - 1)}T00:00:00Z`)) / 86_400_000;
    if (Number(p.days) < 1) p.days = 1; // the first hours of a month
  }
  const none = (v: unknown) => v === undefined || v === null || v === '', missing = [
    !none(p.latitude) && none(p.radius_km) && 'radius_km (in km)', none(p.days) && 'days or months', none(p.min_magnitude) && 'min_magnitude',
  ].filter(Boolean);
  if (missing.length) throw new InputError(`missing ${missing.join(', ')}. Search again with the values in the question. If the question doesn't give one, choose it and tell the user what you chose.`);
  return searchEarthquakes(p, load, now, undefined, around);
}
