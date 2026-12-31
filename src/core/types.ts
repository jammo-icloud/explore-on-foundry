/**
 * The ingestion core's records. Pure data, no I/O. See docs/plan-ingestion.md.
 *
 * What a file said (claims, evidence) is kept apart from what we conclude about it. Evidence holds no
 * resolved place, depth reference or approved name: those are worked out when an item is returned
 * (resolve.ts), so an approval takes effect at once and the order files arrive in changes nothing.
 */

/** verified: matched to a trusted record. stated: the source says so. inferred: we worked it out. */
export type Status = 'verified' | 'stated' | 'inferred' | 'unresolved';

/** Who may see something. `store`: the company's store, limited to `groups` when any are given. */
export interface Access { scope: 'store' | 'private'; owner: string | null; groups: string[]; country: string | null }

/** The signed-in person a request is for. Null means nobody we know: shared, unrestricted items only. */
export interface Principal { id: string; groups: string[] }

/** Where in the file something was found. */
export type Locator =
  | { page: number; box?: { page: number; x0: number; y0: number; x1: number; y1: number } }
  | { line: number }
  | { curve: string; top: number; bottom: number; unit: string };

export interface EntityRef { type: string; key: string; name: string }

export interface Claim {
  claim_id: string;
  doc_id: string;
  entity: EntityRef;
  property: string;
  value: string | number;
  unit: string | null;
  raw: string;          // exactly as the source has it
  locator: Locator;
  method: string;       // what found it, e.g. 'las-header'
  status: 'verified' | 'stated' | 'inferred';
}

export type InterfaceName = 'Citable' | 'Governed' | 'Spatial' | 'Vertical' | 'Temporal' | 'Measured';

/** One citable piece of a file: what search returns. */
export interface Evidence {
  id: string;
  doc_id: string;
  type: string;         // a type some component registered, e.g. 'log-curve'
  section: string;
  text: string;
  locator: Locator;
  entities: EntityRef[];
  /** The entity whose place and time this takes, when it is about exactly one. */
  about: EntityRef | null;
  depth: { top: number; bottom: number; unit: 'm' | 'ft'; reference: 'MD' | 'TVD' | 'TVDSS' } | null;
  measure: { mnemonic: string; description: string; unit: string | null; count: number; min: number; max: number; mean: number } | null;
}

export interface DocRecord {
  doc_id: string;
  sha256: string;
  source_name: string;
  source_url: string | null;
  collection: string | null;   // the set it belongs to in the store; approvals can cover a set
  kind: string;                // the component that read it
  type: string;                // what it is, e.g. 'well log'
  access: Access;
  reader: string;
  entities: EntityRef[];
  evidence: number;
  claims: number;
  notes: string[];             // what the reader could not use
}

// ---------- the interfaces, as returned ----------

export interface Spatial {
  shape: { type: 'Point'; coordinates: [number, number] };
  as_ingested: { latitude: string; longitude: string; crs: string | null };
  crs: string;
  wgs84: [number, number];
  accuracy_m: number;
  status: Status;
  basis: string;
  source: { doc_id: string; locator: Locator };
}
export interface Vertical {
  top: number; bottom: number; unit: 'm' | 'ft'; reference: 'MD' | 'TVD' | 'TVDSS';
  measured_from: { elevation: number; unit: string; datum: string };
  status: Status;
}
export interface Temporal { start: string; end: string; precision: 'day' | 'range'; what: string; status: Status }
export interface Measured { variable: string; label: string; unit: string | null; nature: 'measured' | 'derived' | 'interpreted' | 'predicted'; count: number; min: number; max: number; mean: number; status: Status }

export interface Resolved {
  id: string; doc_id: string; source_name: string; type: string; section: string; text: string; locator: Locator;
  entities: EntityRef[];
  access: Access;
  interfaces: InterfaceName[];
  /** Interfaces this type supports and did not pass, and why. */
  gaps: Array<{ interface: InterfaceName; reason: string }>;
  spatial: Spatial | null; vertical: Vertical | null; temporal: Temporal | null; measured: Measured | null;
}
