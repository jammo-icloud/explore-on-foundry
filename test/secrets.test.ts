import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

const ROOT = join(__dirname, '..', '..'), at = (p: string) => join(ROOT, p);
// TypeScript would turn a plain import() into require(), which can't take a file address.
const load = () => (new Function('u', 'return import(u)') as (u: string) => Promise<unknown>)(pathToFileURL(at('scripts/secrets.mjs')).href) as Promise<{ SECRETS: { name: string; setting: string; starts_with?: string }[]; refuse: (s: unknown, v: string) => string | null; deployment: (vault: string, name: string, value: string) => { properties: { template: unknown; parameters: unknown } } }>;

test('the skill names every secret the install has, exactly, and both agents read the same skill', async () => {
  const { SECRETS } = await load(), skill = readFileSync(at('copilot/appPackage/skills/store-secrets/SKILL.md'), 'utf8');
  const rows = [...skill.matchAll(/^\| `([^`]+)` \|.*\| `([A-Z_]+)` \|$/gm)].map((m) => [m[1], m[2]]);
  assert.deepEqual(rows, SECRETS.map((s) => [s.name, s.setting]));
  for (const s of SECRETS) assert.match(s.name, /^[a-z0-9-]{1,127}$/);
  assert.equal(realpathSync(at('.claude/skills/store-secrets/SKILL.md')), realpathSync(at('copilot/appPackage/skills/store-secrets/SKILL.md')));
});

test('a secret is only ever a secure parameter, and a wrong one is refused without repeating it', async () => {
  const { SECRETS, refuse, deployment } = await load(), d = deployment('kv', 'n', 'sk.VALUE');
  assert.ok(!JSON.stringify(d.properties.template).includes('VALUE')); assert.match(JSON.stringify(d.properties.template), /"value":\{"type":"secureString"\}/);
  assert.equal(refuse(SECRETS[0], 'sk.VALUE'), null);
  for (const bad of ['', 'pk.VALUE', 'sk.VA LUE']) { const why = refuse(SECRETS[0], bad); assert.ok(why && !why.includes('VA'), bad); }
});

test('storing a secret needs a terminal and an install: it never reads one from a pipe or an argument', () => {
  assert.throws(() => execFileSync(process.execPath, [at('scripts/secrets.mjs'), 'nonsense'], { input: 'sk.VALUE', stdio: 'pipe', env: { ...process.env, PATH: '/nonexistent' } }), (e: { stderr: Buffer; stdout: Buffer }) => !`${e.stderr}${e.stdout}`.includes('VALUE'));
});
