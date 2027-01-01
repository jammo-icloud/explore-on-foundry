import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { STARTER_SETS, type StarterPlace } from '../core/starters';
import { accessOf, listPermits } from '../lib/permits';
import { needSteward, starterPlace } from '../lib/store-load';
import { InputError } from '../lib/usgs';
import { ACTION, importsOf, permitsOf, READ, run, type ToolEnv } from './env';
import { coreOf, libraryOf } from './library';

// The first five minutes. What someone is told to try depends on what this install holds and they can see, so a
// suggested question never ends in "I found nothing".

/** What this app has to work with. infra/main.bicep sets it. */
const memory = (): number => Number(process.env.APP_MEMORY_MB) || 512;
const tooBig = (s: { needs_memory_mb: number }) => (s.needs_memory_mb > memory() ? `it holds a very large report, and this install's app is too small to read it. Whoever runs the install can set APP_MEMORY_MB=${s.needs_memory_mb} and run the build again` : null);
const placeOf = (env: ToolEnv): StarterPlace => env.starters ?? starterPlace();

export function registerStart(server: McpServer, env: ToolEnv): void {
  server.registerTool('get_started', {
    title: 'Get started',
    description: 'For someone new to Explore, or who asks what it holds or what to try: what this install covers, what this person can see, questions that it can answer right now, what is waiting for a data steward, and public starter sets that could be added. Read-only.',
    inputSchema: {}, annotations: READ,
  }, () => run(env, 'get_started', async () => {
    const core = coreOf(env), lib = libraryOf(env), { about, packs, questions } = core.profile.assistant, steward = Boolean(env.who && core.profile.stewards.includes(env.who.id));
    const [docs, permits, mine, places, rules] = await Promise.all([lib.list(), listPermits(permitsOf(env), env.who), env.who ? importsOf(env).list(env.who.id) : [], lib.places(), steward ? lib.review() : null]);
    const kinds: Record<string, number> = {}; for (const d of docs) kinds[d.type] = (kinds[d.type] ?? 0) + 1;
    const fleet = packs.includes('disposal-wells'), isWell = (x: { entity: string }) => x.entity.startsWith('well:'), on = places.placed.filter(isWell).length, off = places.unplaced.filter(isWell).length;
    const names = new Set(docs.map((d) => d.source_name.toLowerCase())), have = new Set(permits.map((p) => p.well_id)), placed = new Set(places.placed.map((x) => x.name));
    const can = questions.filter(({ needs: n }) => (!n.fleet || fleet) && (!n.permit_for || have.has(n.permit_for)) && n.files.every((f) => names.has(f.toLowerCase())) && on >= n.wells_on_map && n.places.every((x) => placed.has(x)));
    return {
      covers: about || null,
      you_can_see: { subsurface_files: docs.length, by_type: kinds, wells_in_them: on + off, permits: permits.length, private_to_you: docs.filter((d) => d.access.scope === 'private').length + permits.filter((p) => accessOf(p).scope === 'private').length, being_read: mine.filter((m) => m.state === 'waiting').length, ...(fleet ? { demonstration_disposal_wells: 300 } : {}) },
      first_step: docs.length || permits.length ? 'ask one of the questions in try_these' : 'there are no documents yet: bring your own, or add a starter set',
      try_these: can.slice(0, 5).map((q) => ({ question: q.ask, shows: q.shows })),
      ...(off ? { not_on_the_map: { wells: off, why: 'their files don\'t say what their coordinates are measured against, or no data steward has approved it. Everything else about them can be asked' } } : {}),
      you_are_a_data_steward: steward,
      ...(rules ? { waiting_for_your_decision: { questions: rules.proposals.length, first: rules.proposals.slice(0, 3).map((p) => p.question), how: 'review_data shows each with its evidence' } } : {}),
      starter_sets: await Promise.all(STARTER_SETS.map(async (s) => {
        const loaded = docs.filter((d) => d.collection === s.collection).length, state = loaded === s.files.length ? null : await placeOf(env).state(s.id), fits = s.profile === core.profile.id, small = fits ? tooBig(s) : null;
        return {
          set_id: s.id, title: s.title, about: s.about, publisher: s.publisher, licence: s.licence, sources: [...new Set(s.files.map((f) => f.page))], files: s.files.length, size_mb: Math.round(s.files.reduce((n, f) => n + (f.part?.packed ?? f.bytes), 0) / 1e6), pages: s.pages,
          cost: `about US$${s.cost_usd}, once, to read it`, time: `about ${s.minutes.text} minutes until its text can be searched, then ${s.minutes.figures} more for its figures`,
          state: loaded === s.files.length ? 'loaded' : state?.state ?? 'not added', ...(state?.why ? { why: state.why } : {}),
          can_be_added_here: fits && !small && loaded < s.files.length, ...(small && loaded < s.files.length ? { why_not: small } : fits ? {} : { why_not: 'this install is set up for another company\'s files and area. It needs an install of its own' }),
        };
      })),
    };
  }, 'failed'));

  server.registerTool('add_starter_set', {
    title: 'Add a public starter set',
    description: 'For the data steward: download one public data set from get_started into the company\'s store and read it, for everyone. It costs money. Use it only after showing the user the set\'s source, licence, size, cost and time, and they said yes.',
    inputSchema: { title: z.string().describe('The set\'s title from get_started, exactly. The user sees it when asked to confirm.'), set_id: z.string().describe('The set_id from get_started.') },
    annotations: { ...ACTION, openWorldHint: true },
  }, (a) => run(env, 'add_starter_set', async () => {
    const core = coreOf(env), who = needSteward(core, env.who), s = STARTER_SETS.find((x) => x.id === a.set_id.trim());
    if (!s) throw new InputError(`there is no starter set "${a.set_id}". There are: ${STARTER_SETS.map((x) => x.id).join(', ')}`);
    if (s.title.toLowerCase() !== a.title.trim().toLowerCase()) throw new InputError(`that set is "${s.title}", not "${a.title}". Check with the user which they mean`);
    if (s.profile !== core.profile.id) throw new InputError('this install is set up for another company\'s files and area, so this set can\'t be added here');
    const small = tooBig(s); if (small) throw new InputError(small);
    const had = await placeOf(env).state(s.id), all = (await libraryOf(env).list()).filter((d) => d.collection === s.collection).length === s.files.length;
    // After an hour something went wrong that nobody noted, so it may be started again: what is there is skipped.
    if (all || (had && had.state !== 'failed' && Date.now() - Date.parse(had.at) < 3600e3)) throw new InputError('this set has already been added. get_started shows how far it is');
    await placeOf(env).note(s.id, { state: 'downloading', at: new Date().toISOString() });
    await core.store.log({ at: new Date().toISOString(), by: who.id, what: 'added starter set', detail: `${s.id}: ${[...new Set(s.files.map((f) => f.page))].join(' ')}` });
    env.enqueue([{ starter: s.id, by: who.id }]);
    return { started: true, title: s.title, visible_to: 'everyone in the company who can use Explore', credit: s.credit, note: 'Downloading and reading in the background. get_started shows its state.' };
  }, 'failed'));
}
