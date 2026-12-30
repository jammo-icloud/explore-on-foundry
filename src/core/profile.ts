/**
 * The company profile: everything about one company's files that the core must not know by itself.
 * An install has one. It changes only by an approved rule, which makes a new version and keeps the old.
 */
import { z } from 'zod';

const Regex = z.string().refine((s) => { try { new RegExp(s, 'i'); return true; } catch { return false; } }, 'not a valid pattern');

export const ProfileSchema = z.object({
  name: z.string().min(1),
  country: z.string().nullable(),
  /** People who may approve rules, by their Entra object id. */
  stewards: z.array(z.string()),
  date_order: z.enum(['dmy', 'mdy']).nullable(),
  /** How a well is told apart. `pattern` pulls the id out of whatever surrounds it. */
  identifiers: z.array(z.object({ property: z.string(), pattern: Regex })),
  /** Log header mnemonics to properties. */
  header: z.record(z.string(), z.string()),
  /** Curve families: their usual mnemonics, and whether they are measured or worked out. */
  curves: z.record(z.string(), z.object({ label: z.string(), nature: z.enum(['measured', 'derived', 'interpreted', 'predicted']), aliases: z.array(z.string()) })),
  /** Document types, and the facts to pull from each: group 1 of the pattern is the value. */
  documents: z.array(z.object({
    type: z.string(), match: Regex,
    /** Places the well's name is printed. Two must agree (the file name counts as one), since a page can be misread. */
    well_names: z.array(Regex),
    facts: z.array(z.object({ property: z.string(), pattern: Regex, unit: z.string().nullable() })),
  })),
});
export type Profile = z.infer<typeof ProfileSchema>;

export type Rule =
  | { kind: 'coordinate-system'; collection: string; crs: string }
  | { kind: 'curve-alias'; mnemonic: string; family: string };
export interface ApprovedRule { version: number; rule: Rule; by: string; at: string; reason: string; undone?: { by: string; at: string } }

/** The profile and the rules in force: what resolve.ts works from. */
export class Rulebook {
  constructor(readonly profile: Profile, readonly history: ReadonlyArray<ApprovedRule> = []) {}
  get version(): number { return this.history.length + this.history.filter((r) => r.undone).length; }
  private active() { return this.history.filter((r) => !r.undone); }

  crsFor(collection: string | null): { crs: string; by: string; at: string } | null {
    if (!collection) return null;
    for (const r of [...this.active()].reverse()) if (r.rule.kind === 'coordinate-system' && r.rule.collection === collection) return { crs: r.rule.crs, by: r.by, at: r.at };
    return null;
  }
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
