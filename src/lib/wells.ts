/**
 * Synthetic saltwater disposal (SWD) wells for a fictional operator, on real
 * locations.
 *
 * - Locations, injection zones, pressure limits and permitted volumes are real:
 *   300 Delaware Basin disposal wells from the Texas Railroad Commission's UIC
 *   dataset (data/permian-swd.json, see scripts/fetch-wells.mjs). Data courtesy
 *   of the Railroad Commission of Texas.
 * - Everything else is synthetic and deterministic from SEED: the operator
 *   ("Mesquite Basin Operating", fictional), well ids SWD-001..SWD-300, status,
 *   current injection rate and wellhead pressure.
 * - Actions (reduce, increase, shut in) are appended to an action log; a well's
 *   current state is its generated state with its actions applied in order.
 *
 * No I/O, except wellsNearPointOrEvent, which looks an earthquake up in the saved USGS copy. The action log is
 * passed in (see well-store.ts).
 */

import data from '../../data/permian-swd.json';
import { rngFloat, rngFor, rngWeighted } from './rng';
import { getEarthquake, InputError, type LoadCatalog } from './usgs';

export const SEED = 'mesquite-basin-2026';
export const OPERATOR = 'Mesquite Basin Operating (fictional)';
export const MAX_NEAR_KM = 100;

export type WellStatus = 'injecting' | 'shut_in' | 'maintenance';

export interface Well {
  well_id: string;
  operator: string;
  status: WellStatus;
  injection_rate_bbl_per_day: number;
  wellhead_pressure_psi: number;
  permitted_bbl_per_day: number;
  max_injection_pressure_psi: number | null;
  injection_zone_ft: { top: number | null; bottom: number | null };
  latitude: number;
  longitude: number;
  rrc: { uic_number: string; api_no: string };
  last_action: Action | null;
}

export type ActionTool = 'reduce_injection_rate' | 'increase_injection_rate' | 'shut_in_well';

export interface Action {
  action_id: string;
  at: string;
  tool: ActionTool;
  well_id: string;
  reason: string;
  before: { status: WellStatus; injection_rate_bbl_per_day: number };
  after: { status: WellStatus; injection_rate_bbl_per_day: number };
}

interface Row {
  uic_number: string;
  api_no: string;
  latitude: number;
  longitude: number;
  top_inj_zone_ft: number | null;
  bottom_inj_zone_ft: number | null;
  max_injection_pressure_psi: number | null;
  permitted_bbl_per_day: number;
}

const round = (n: number, to = 10) => Math.round(n / to) * to;

/** Story overrides: the question set names SWD-014, so it is always injecting. */
const STORY: Record<string, WellStatus> = { 'SWD-014': 'injecting' };

/** The generated fleet, before any actions. Same output on every call. */
export const BASE: ReadonlyArray<Well> = (data.wells as Row[]).map((r, i) => {
  const rng = rngFor(SEED, r.uic_number);
  const drawn = rngWeighted<WellStatus>(rng, ['injecting', 'shut_in', 'maintenance'], [85, 10, 5]);
  const status = STORY[`SWD-${String(i + 1).padStart(3, '0')}`] ?? drawn;
  const rate = status === 'injecting' ? round(r.permitted_bbl_per_day * rngFloat(rng, 0.35, 0.9)) : 0;
  const maxP = r.max_injection_pressure_psi ?? 1500;
  const pressure = status === 'injecting' ? round(maxP * rngFloat(rng, 0.4, 0.85), 5) : round(maxP * rngFloat(rng, 0.05, 0.2), 5);
  return {
    well_id: `SWD-${String(i + 1).padStart(3, '0')}`,
    operator: OPERATOR,
    status,
    injection_rate_bbl_per_day: rate,
    wellhead_pressure_psi: pressure,
    permitted_bbl_per_day: r.permitted_bbl_per_day,
    max_injection_pressure_psi: r.max_injection_pressure_psi,
    injection_zone_ft: { top: r.top_inj_zone_ft, bottom: r.bottom_inj_zone_ft },
    latitude: r.latitude,
    longitude: r.longitude,
    rrc: { uic_number: r.uic_number, api_no: r.api_no },
    last_action: null,
  };
});

/** "SWD-14", "swd 14", "SWD-014" and "14" all name SWD-014. */
export function normaliseWellId(id: unknown): string {
  const m = /^\s*(?:swd)?[\s_-]*0*(\d{1,3})\s*$/i.exec(String(id ?? ''));
  const n = m ? Number(m[1]) : NaN;
  if (!n || n > BASE.length) throw new InputError(`well_id must name one of SWD-001 to SWD-${String(BASE.length).padStart(3, '0')}`);
  return `SWD-${String(n).padStart(3, '0')}`;
}

/** Apply a well's actions, oldest first. */
export function current(base: Well, actions: ReadonlyArray<Action>): Well {
  const mine = actions.filter((a) => a.well_id === base.well_id).sort((a, b) => a.at.localeCompare(b.at));
  if (!mine.length) return base;
  const last = mine[mine.length - 1];
  const pressureScale = base.injection_rate_bbl_per_day > 0 ? last.after.injection_rate_bbl_per_day / base.injection_rate_bbl_per_day : 0;
  return {
    ...base,
    status: last.after.status,
    injection_rate_bbl_per_day: last.after.injection_rate_bbl_per_day,
    wellhead_pressure_psi: last.after.status === 'injecting' ? round(base.wellhead_pressure_psi * Math.min(pressureScale, 1.3), 5) : round(base.wellhead_pressure_psi * 0.15, 5),
    last_action: last,
  };
}

export function getWell(id: unknown, actions: ReadonlyArray<Action>): Well {
  const wid = normaliseWellId(id);
  return current(BASE.find((w) => w.well_id === wid)!, actions);
}

function km(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

export function wellsNear(params: Record<string, unknown>, actions: ReadonlyArray<Action>) {
  const lat = Number(params.latitude);
  const lon = Number(params.longitude);
  const radius = params.radius_km === undefined ? 25 : Number(params.radius_km);
  const limit = params.limit === undefined ? 20 : Number(params.limit);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) throw new InputError('latitude and longitude are required, in decimal degrees');
  if (!Number.isFinite(radius) || radius < 1 || radius > MAX_NEAR_KM) throw new InputError(`radius_km must be between 1 and ${MAX_NEAR_KM}`);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new InputError('limit must be an integer between 1 and 100');
  const status = params.status === undefined ? undefined : String(params.status);
  if (status && !['injecting', 'shut_in', 'maintenance'].includes(status)) throw new InputError('status must be injecting, shut_in or maintenance');
  const near = BASE
    .map((w) => ({ w, d: km(lat, lon, w.latitude, w.longitude) }))
    .filter(({ d }) => d <= radius)
    .map(({ w, d }) => ({ ...current(w, actions), distance_km: Math.round(d * 10) / 10 }))
    .filter((w) => !status || w.status === status)
    .sort((a, b) => a.distance_km - b.distance_km);
  return {
    operator: OPERATOR,
    center: { latitude: lat, longitude: lon },
    radius_km: radius,
    count: near.length,
    wells: near.slice(0, limit).map((w) => ({
      well_id: w.well_id, status: w.status, distance_km: w.distance_km,
      injection_rate_bbl_per_day: w.injection_rate_bbl_per_day, permitted_bbl_per_day: w.permitted_bbl_per_day,
      wellhead_pressure_psi: w.wellhead_pressure_psi, latitude: w.latitude, longitude: w.longitude,
    })),
  };
}

/**
 * wells_near's entry point. With event_id, the centre is that earthquake's own location, looked up
 * here: a model that copies coordinates between calls can get them wrong, and the wells with them
 * (seen on 2026-12-25). An event_id wins over any coordinates given with it.
 */
export async function wellsNearPointOrEvent(params: Record<string, unknown>, actions: ReadonlyArray<Action>, load?: LoadCatalog) {
  if (params.event_id === undefined || params.event_id === '') return wellsNear(params, actions);
  const r = await getEarthquake(params.event_id, load);
  if (!r.found || !r.earthquake) throw new InputError(`no earthquake ${String(params.event_id)} in the saved USGS catalog; use an id exactly as search_earthquakes returned it`);
  const { id, place, magnitude, occurred_at, latitude, longitude } = r.earthquake;
  return { earthquake: { id, place, magnitude, occurred_at }, ...wellsNear({ ...params, latitude, longitude }, actions) };
}

function reason(params: Record<string, unknown>): string {
  const r = String(params.reason ?? '').trim();
  if (r.length < 5) throw new InputError('reason is required: say why, in a few words');
  return r.slice(0, 500);
}

/** Validate an action and work out its before and after. The caller stores it. */
export function planAction(tool: ActionTool, params: Record<string, unknown>, actions: ReadonlyArray<Action>, now: Date, id: string): Action {
  const well = getWell(params.well_id, actions);
  const why = reason(params);
  const before = { status: well.status, injection_rate_bbl_per_day: well.injection_rate_bbl_per_day };
  let after: Action['after'];
  if (tool === 'shut_in_well') {
    if (well.status === 'shut_in') throw new InputError(`${well.well_id} is already shut in`);
    after = { status: 'shut_in', injection_rate_bbl_per_day: 0 };
  } else {
    const rate = Number(params.rate_bbl_per_day);
    if (!Number.isFinite(rate) || rate < 0) throw new InputError('rate_bbl_per_day must be a number, 0 or more');
    if (well.status !== 'injecting') throw new InputError(`${well.well_id} is ${well.status}; only an injecting well's rate can change`);
    if (tool === 'reduce_injection_rate' && rate >= well.injection_rate_bbl_per_day) throw new InputError(`rate_bbl_per_day must be below the current ${well.injection_rate_bbl_per_day} bbl/day`);
    if (tool === 'increase_injection_rate') {
      if (rate <= well.injection_rate_bbl_per_day) throw new InputError(`rate_bbl_per_day must be above the current ${well.injection_rate_bbl_per_day} bbl/day`);
      if (rate > well.permitted_bbl_per_day) throw new InputError(`rate_bbl_per_day can't exceed the permitted ${well.permitted_bbl_per_day} bbl/day`);
    }
    after = { status: 'injecting', injection_rate_bbl_per_day: Math.round(rate) };
  }
  return { action_id: id, at: now.toISOString(), tool, well_id: well.well_id, reason: why, before, after };
}
