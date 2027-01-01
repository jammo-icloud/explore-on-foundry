/**
 * The company profile: everything about one company's files that the core must not know by itself.
 * An install has one. It changes only by an approved rule, which makes a new version and keeps the old.
 */
import { z } from 'zod';
import { readStyle, type MapStyle } from '../map/look';

const Regex = z.string().refine((s) => { try { new RegExp(s, 'i'); return true; } catch { return false; } }, 'not a valid pattern');

const Facts = z.array(z.object({ property: z.string(), pattern: Regex, unit: z.string().nullable() }));

/** Questions to suggest to someone new. Each was asked and its answer checked, and is offered only while this install still holds what it needs. */
const Questions = z.array(z.object({
  ask: z.string(), shows: z.enum(['answer', 'map']),
  needs: z.object({ files: z.array(z.string()).default([]), permit_for: z.string().nullable().default(null), fleet: z.boolean().default(false), wells_on_map: z.number().int().default(0), places: z.array(z.string()).default([]) }).default({ files: [], permit_for: null, fleet: false, wells_on_map: 0, places: [] }),
}));

export const ProfileSchema = z.object({
  /** The file's own name, which COMPANY_PROFILE and starter sets use. */
  id: z.string().default(''),
  name: z.string().min(1),
  country: z.string().nullable(),
  /** People who may approve rules, by their Entra object id. */
  stewards: z.array(z.string()),
  date_order: z.enum(['dmy', 'mdy']).nullable(),
  /** What the research agent is told about this install, after its general instructions: what the files cover, and which extra subjects it knows (agents/packs/). */
  assistant: z.object({ about: z.string().max(2000), packs: z.array(z.string().regex(/^[a-z-]+$/)).default([]), questions: Questions.default([]) }).default({ about: '', packs: [], questions: [] }),
  /** How a well is told apart. `pattern` pulls the id out of whatever surrounds it. */
  identifiers: z.array(z.object({ property: z.string(), pattern: Regex })),
  /** Log header mnemonics to properties. */
  header: z.record(z.string(), z.string()),
  /** Curve families: their usual mnemonics, and whether they are measured or worked out. */
  curves: z.record(z.string(), z.object({ label: z.string(), nature: z.enum(['measured', 'derived', 'interpreted', 'predicted']), aliases: z.array(z.string()) })),
  /** Document types, and the facts to pull from each: group 1 of the pattern is the value. */
  /**
   * How things other than a file's own well are named: survey lines, drill holes, areas, and the surfaces and faults in a 3D model (by the name in the file). Each spelling of one
   * thing gets one name: `$1` is the pattern's first group, padded with zeros to `pad` digits.
   */
  entities: z.array(z.object({ type: z.string(), pattern: Regex, name: z.string(), pad: z.number().int().optional() })).default([]),
  /** What depths in 3D model files are measured from, since those files don't say. A steward's decision, so it is marked as inferred. */
  surface_depths_from: z.enum(['sea level']).nullable().default(null),
  /** How this company's maps look, as a map style (src/map/look.ts). A person's own style and what they ask for go on top. */
  map_style: z.unknown().transform((v, ctx): MapStyle | null => { if (v == null) return null; try { return readStyle(v); } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER; } }).default(null),
  documents: z.array(z.object({
    type: z.string(), match: Regex,
    /** Places the well's name is printed. Two must agree (the file name counts as one), since a page can be misread. */
    well_names: z.array(Regex),
    facts: Facts,
    /** Tables that list things, one a row. `match` is tried on the caption, `name` and `columns` on the headings. */
    tables: z.array(z.object({ match: Regex, type: z.string(), name: Regex, columns: z.array(z.object({ heading: Regex, property: z.string(), unit: z.string().nullable() })) })).default([]),
    /** Facts about one named thing that isn't the file's well. Looked for in each line, in two lines together, and in table rows with their cells joined by " | ". */
    places: z.array(z.object({ type: z.string(), name: z.string(), facts: Facts })).default([]),
    /** What depths on its sections are measured from, when the sections don't say. A steward's decision, so it is marked as inferred. */
    section_depths_from: z.enum(['sea level']).nullable().default(null),
  })),
});
export type Profile = z.infer<typeof ProfileSchema>;

export type Rule =
  | { kind: 'coordinate-system'; collection: string; crs: string }
  /** For numbers in grid metres: a datum and a zone. */
  | { kind: 'grid-system'; collection: string; crs: string }
  | { kind: 'depth-origin'; collection: string; from: 'sea level' }
  | { kind: 'curve-alias'; mnemonic: string; family: string };
export interface ApprovedRule { version: number; rule: Rule; by: string; at: string; reason: string; undone?: { by: string; at: string } }

/** The profile and the rules in force: what resolve.ts works from. */
export class Rulebook {
  constructor(readonly profile: Profile, readonly history: ReadonlyArray<ApprovedRule> = []) {}
  get version(): number { return this.history.length + this.history.filter((r) => r.undone).length; }
  private active() { return this.history.filter((r) => !r.undone); }

  private forCollection<K extends Rule['kind']>(kind: K, collection: string | null) {
    const r = collection === null ? undefined : [...this.active()].reverse().find((x) => x.rule.kind === kind && 'collection' in x.rule && x.rule.collection === collection);
    return r ? { rule: r.rule as Extract<Rule, { kind: K }>, by: r.by, at: r.at } : null;
  }
  crsFor(collection: string | null): { crs: string; by: string; at: string } | null { const r = this.forCollection('coordinate-system', collection); return r && { crs: r.rule.crs, by: r.by, at: r.at }; }
  gridFor(collection: string | null): { crs: string; by: string; at: string } | null { const r = this.forCollection('grid-system', collection); return r && { crs: r.rule.crs, by: r.by, at: r.at }; }
  depthsFor(collection: string | null): { from: 'sea level'; by: string; at: string } | null { const r = this.forCollection('depth-origin', collection); return r && { from: r.rule.from, by: r.by, at: r.at }; }
  curve(mnemonic: string): { variable: string; label: string; nature: Profile['curves'][string]['nature']; approved: boolean } | null {
    const m = mnemonic.toUpperCase();
    for (const [variable, c] of Object.entries(this.profile.curves)) if (c.aliases.some((a) => a.toUpperCase() === m)) return { variable, label: c.label, nature: c.nature, approved: false };
    for (const r of [...this.active()].reverse()) {
      if (r.rule.kind === 'curve-alias' && r.rule.mnemonic.toUpperCase() === m) {
        const c = this.profile.curves[r.rule.family];
        if (c) return { variable: r.rule.family, label: c.label, nature: c.nature, approved: true };
      }
    }
    return null;
  }
}
