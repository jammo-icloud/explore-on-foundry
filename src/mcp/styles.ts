import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import seismicReview from '../../profiles/map-styles/seismic-review.json';
import { Refused } from '../core/ingest';
import { MAX_STYLES, styleKey, TableStyles, type Styles } from '../core/styles';
import { liveProfile, table } from '../lib/live';
import { InputError } from '../lib/usgs';
import { layered, readStyle, StyleError, styleFile, type MapStyle } from '../map/look';
import { ACTION, READ, run, type ToolEnv } from './env';

// Map styles: how a map looks, as a small JSON file (src/map/look.ts). show_map takes one by name, or changes written
// out, or both; the tools here keep a person's own. What is in force is put together in one place, styleFor.

let live: Styles | null = null;
const stylesOf = (env: ToolEnv): Styles => env.styles ?? (live ??= new TableStyles(table('mapstyles')));
const signedIn = (env: ToolEnv) => { if (!env.who) throw new Refused('this needs a signed-in person'); return env.who; };
/** Ready-made styles anyone can name. To add one, put its file in profiles/map-styles and list it here. */
const READY = [seismicReview].map((s) => readStyle(s));
const ready = (name: string) => READY.find((s) => styleKey(s.name!) === styleKey(name)) ?? null;
const MOST = 8000; // characters: far more than every field needs

const read = (text: string): MapStyle => {
  if (text.length > MOST) throw new InputError(`a style is at most ${MOST} characters`);
  try { return readStyle(text); } catch (e) { if (e instanceof StyleError) throw new InputError(e.message); throw e; }
};
async function named(env: ToolEnv, name: string): Promise<MapStyle> {
  const own = ready(name); if (own) return own;
  const mine = env.who && (await stylesOf(env).get(env.who.id, name)); if (mine) return read(JSON.stringify(mine.style));
  const all = [...READY.map((s) => s.name!), ...(env.who ? (await stylesOf(env).list(env.who.id)).map((s) => s.name) : [])];
  throw new InputError(`there is no map style called "${name}". There are: ${all.join(', ')}`);
}

export const styleArgs = {
  style: z.string().describe('Name of a saved or ready-made map style, from list_map_styles. Only when the user asks for one.').optional(),
  style_changes: z.string().describe('How the map should look, only when the user asks: JSON text with just what changes, e.g. {"earthquake":{"color":"#1f6feb","size":{"by":"depth_km"}},"well":{"icon":"square-dashed-plus"},"map":{"background":"satellite","hide":["area"]}}. Kinds: well, earthquake, survey_line, section, area, surface, fault. Fields: color (#RRGGBB, or {"by":"magnitude","stops":[[2,"#9ecae1"],[5,"#08306b"]]}), size, icon, width, opacity, labels. map: background, theme, legend, hide, depth_exaggeration. Goes on top of style. A wrong value is refused with the allowed ones.').optional(),
};
/**
 * The style in force for one map: the company's, then the named one, then what was asked for now. `asked` is the last two
 * together, which goes with the map's reference, so the page draws what was shown even if the saved style changes later.
 */
export async function styleFor(env: ToolEnv, a: { style?: string; style_changes?: string }): Promise<{ style: MapStyle | null; asked: MapStyle | null }> {
  const name = a.style?.trim(), text = a.style_changes?.trim(), company = (env.core?.profile ?? liveProfile()).map_style;
  const parts = [name ? await named(env, name) : null, text ? read(text) : null], given = parts.some(Boolean);
  // Kept with its nulls: one takes back what the company's style sets.
  const asked = given ? (Object.assign({}, ...(['well', 'earthquake', 'survey_line', 'section', 'area', 'surface', 'fault', 'map'] as const).flatMap((k) => (parts.some((p) => p?.[k]) ? [{ [k]: Object.assign({}, ...parts.map((p) => p?.[k] ?? {})) }] : []))) as MapStyle) : null;
  return { style: layered(company, asked), asked };
}

const NAME = z.string().describe('The style\'s name, a few words, e.g. "depth review". The user sees it when asked to confirm.');
export function registerStyles(server: McpServer, env: ToolEnv): void {
  server.registerTool('save_map_style', {
    title: 'Save a map style',
    description: 'Save how a map looks under a name, so the user can ask for it again. Only this user can see it. Use it when they ask to keep a look, or give a style file to keep. show_map\'s reply gives the style to pass here.',
    inputSchema: { name: NAME, style: z.string().describe('The whole style as JSON text, as show_map or list_map_styles gave it, or as the user gave it.'), replace: z.boolean().describe('True to replace their style of the same name. Only when the user says so.').optional() },
    annotations: ACTION,
  }, (a) => run(env, 'save_map_style', async () => {
    const who = signedIn(env), name = a.name.trim().replace(/\s+/g, ' '), { map_style: _, name: __, ...style } = read(a.style); // nulls stay: they take back what the company's style sets
    if (name.length < 2 || name.length > 60) throw new InputError('give the style a name of 2 to 60 characters');
    if (!Object.keys(style).length) throw new InputError('that style sets nothing, so there is nothing to save');
    if (ready(name)) throw new InputError(`"${name}" is a ready-made style. Use another name`);
    const all = await stylesOf(env).list(who.id), had = all.find((s) => styleKey(s.name) === styleKey(name));
    if (had && !a.replace) throw new InputError(`the user already has a style called "${had.name}". Ask whether to replace it, or use another name`);
    if (!had && all.length >= MAX_STYLES) throw new InputError(`a person can keep ${MAX_STYLES} styles. Delete one first`);
    await stylesOf(env).put(who.id, name, style);
    return { saved: name, replaced: Boolean(had), visible_to: 'only you' };
  }, 'failed'));

  server.registerTool('list_map_styles', {
    title: 'List map styles',
    description: 'The user\'s saved map styles and the ready-made ones, by name. With a name: that style as its JSON file, to show, change, or give to someone else. Read-only.',
    inputSchema: { name: z.string().describe('Only this style, with its file.').optional() }, annotations: READ,
  }, (a) => run(env, 'list_map_styles', async () => {
    const who = signedIn(env), name = a.name?.trim();
    if (name) { const s = await named(env, name), own = ready(name); return { name: own?.name ?? name, ready_made: Boolean(own), file: styleFile(s, own?.name ?? name) }; }
    return { yours: (await stylesOf(env).list(who.id)).map((s) => ({ name: s.name, saved_at: s.at })), ready_made: READY.map((s) => s.name) };
  }, 'failed'));

  server.registerTool('delete_map_style', {
    title: 'Delete a map style',
    description: 'Delete one of the user\'s own saved map styles. Maps already shown don\'t change. Use it only when the user asks.',
    inputSchema: { name: NAME }, annotations: { ...ACTION, destructiveHint: true },
  }, (a) => run(env, 'delete_map_style', async () => {
    const who = signedIn(env), name = a.name.trim(); if (ready(name)) throw new InputError('that one is ready-made, and can\'t be deleted');
    if (!(await stylesOf(env).drop(who.id, name))) throw new InputError('the user has no style of that name; list_map_styles shows them');
    return { deleted: name };
  }, 'failed'));
}
