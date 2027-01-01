// What the research agent is told and may use in this install: its general instructions, then what the company's
// profile says about its files, then any extra subjects (agents/packs/). agent.mjs deploys it.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), read = (p) => readFileSync(join(root, p), 'utf8').trim();
const TOOLS = ['search_subsurface', 'read_pages', 'calculate', 'list_documents', 'get_document', 'subsurface_wells'];
// Tools a subject brings. Without the subject the agent doesn't see them, so it can't wander into them.
const PACKS = { 'disposal-wells': ['wells_near', 'get_well', 'search_earthquakes', 'get_earthquake', 'search_documents'] };

export function advisor(profile) {
  const { about = '', packs = [] } = JSON.parse(read(`profiles/${profile}.json`)).assistant ?? {};
  for (const p of packs) if (!PACKS[p]) throw new Error(`profiles/${profile}.json names a subject there is no pack for: ${p}`);
  return {
    instructions: [read('agents/explore-advisor.instructions.md'), about && `## This install\n\n${about}`, ...packs.map((p) => read(`agents/packs/${p}.md`))].filter(Boolean).join('\n\n'),
    tools: [...TOOLS, ...packs.flatMap((p) => PACKS[p])],
  };
}
