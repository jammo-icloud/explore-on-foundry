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
  /** A picture in the file, with what it says. Left out for everything else. */
  figure?: Figure;
  /** A surface or fault from a 3D model: what its vertical axis is, and its range, positive down. */
  surface?: { axis: 'depth' | 'two-way time'; unit: 'm' | 's'; top: number; bottom: number };
  measure: { mnemonic: string; description: string; unit: string | null; count: number; min: number; max: number; mean: number } | null;
}

export type FigureKind = 'seismic_section' | 'map' | 'chart' | 'diagram' | 'well_log' | 'table_image' | 'photo' | 'other';
export interface Figure {
  /** The reader's id. Its picture is kept under this name. */
  id: string;
  label: string | null;          // 'Figure 8'
  caption: string | null;
  /** What it is, from a model that looked at it. Null: nobody has looked yet. */
  kind: FigureKind | null;
  /** The scale of a section that has one clear plot, read from the figure itself. */
  section: SectionScale | null;
  /** Why there is no scale, for a section. */
  no_scale: string | null;
  /** Where the figure contradicts itself. A person should look. */
  doubts: string[];
}
/** What turns a picture into a place: the line, the shot numbers read along it, and its vertical axis. resolve.ts works out the rest. */
export interface SectionScale {
  line: EntityRef;
  /** Shot numbers printed at its ticks, as a text reader read them, and where: 0 is the left side of the plot, 1 the right. Some are misread. */
  shots: Array<{ at: number; shot: number }>;
  /** From one tick to the next, on the same scale. Null when they aren't even. */
  tick: number | null;
  /** How long the caption says it is. It must agree with its shots (resolve.ts). */
  length_km: number | null;
  axis: 'depth' | 'two-way time'; unit: 'm' | 's'; top: number; bottom: number;
  /** The plot inside the picture, as fractions of its width and height. */
  plot: { x0: number; y0: number; x1: number; y1: number };
}

/** What a person said when the file left it out (questions.ts). */
export interface Answer { question: string; value: string; by: string; at: string }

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
  /** Its owner's answers to what it leaves out. They count for a private file only. */
  answers?: Answer[];
  /** Still being looked at (later.ts): steps left, of how many, and failed tries at the present one. Gone when finished. */
  later?: { left: number; of: number; tries: number; since: string };
}

// ---------- the interfaces, as returned ----------

export type Shape = { type: 'Point'; coordinates: [number, number] } | { type: 'LineString'; coordinates: Array<[number, number]> } | { type: 'Polygon'; coordinates: Array<Array<[number, number]>> };
export interface Spatial {
  shape: Shape;
  as_ingested: { latitude: string; longitude: string; crs: string | null }; // for a grid, its northing and easting
  crs: string;
  /** One point to go to: the place itself, where a line's first shot is, or the middle of an area. */
  wgs84: [number, number];
  /** For a survey line: its shots from the first end to the last, or for a section those at its left and right sides, and its length in km, worked out and checked against what the source says. */
  shots?: { first: number; last: number };
  length_km?: number;
  /** For a section: how far along its line it may be off, from how well its shot numbers could be read. */
  within_km?: number;
  accuracy_m: number;
  status: Status;
  basis: string;
  source: { doc_id: string; locator: Locator };
}
/** Two-way time is a reference of its own. It is never turned into a depth here: that takes a named conversion. */
export interface Vertical {
  top: number; bottom: number; unit: 'm' | 'ft' | 's'; reference: 'MD' | 'TVD' | 'TVDSS' | 'TWT';
  measured_from: { elevation: number; unit: string; datum: string } | null;
  status: Status;
  /** Where it comes from, when not from the file. */
  basis?: string;
}
export interface Temporal { start: string; end: string; precision: 'day' | 'range'; what: string; status: Status }
export interface Measured { variable: string; label: string; unit: string | null; nature: 'measured' | 'derived' | 'interpreted' | 'predicted'; count: number; min: number; max: number; mean: number; status: Status; basis?: string }

export interface Resolved {
  id: string; doc_id: string; source_name: string; type: string; section: string; text: string; locator: Locator;
  entities: EntityRef[];
  access: Access;
  interfaces: InterfaceName[];
  /** Interfaces this type supports and did not pass, and why. */
  gaps: Array<{ interface: InterfaceName; reason: string }>;
  figure: Figure | null; surface?: Evidence['surface'];
  spatial: Spatial | null; vertical: Vertical | null; temporal: Temporal | null; measured: Measured | null;
}
