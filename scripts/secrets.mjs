/**
 * Secrets a person supplies, kept in this install's Key Vault (infra/secrets.json lists them, infra/vault.bicep makes the vault).
 *
 *   node scripts/secrets.mjs                 what there is, whether it's stored, and whether the app can read it
 *   node scripts/secrets.mjs set <name>      asks for the value (nothing shows as you type), stores it, tells the app
 *
 * The value goes from the prompt to Azure over HTTPS and nowhere else: not a file, an argument, a log or the
 * deployment history (a secureString parameter). It is written by an Azure deployment because the vault has no public
 * network access, which deployments don't need. Nothing here can read a stored value back.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STATE } from './install.mjs';
import { fileURLToPath } from 'node:url';

const at = (p) => new URL(`../${p}`, import.meta.url);
export const SECRETS = JSON.parse(readFileSync(at('infra/secrets.json'), 'utf8'));

/** Why a value can't be the one asked for, or null. Never repeats the value. */
export const refuse = (s, value) => (!value ? 'nothing was entered' : /\s/.test(value) ? 'it has a space or a line break in it' : s.starts_with && !value.startsWith(s.starts_with) ? `it should start with ${s.starts_with}` : null);

/** The deployment that stores one secret. The value is only ever in `parameters`, typed secureString. */
export const deployment = (vault, name, value) => ({ properties: {
  mode: 'Incremental',
  parameters: { value: { value } },
  template: {
    $schema: 'https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#', contentVersion: '1.0.0.0',
    parameters: { value: { type: 'secureString' } },
    resources: [{ type: 'Microsoft.KeyVault/vaults/secrets', apiVersion: '2023-07-01', name: `${vault}/${name}`, properties: { value: "[parameters('value')]", attributes: { enabled: true } } }],
  },
} });

/** Reads one line from the keyboard without showing it. */
function ask(prompt) {
  if (!process.stdin.isTTY) throw new Error('run this in a terminal: it asks for the value, so it is never in a command or a file');
  return new Promise((done, stop) => {
    let text = ''; const input = process.stdin;
    process.stderr.write(prompt); input.setRawMode(true); input.resume(); input.setEncoding('utf8');
    const end = (f) => { input.setRawMode(false); input.pause(); input.off('data', read); process.stderr.write('\n'); f(); };
    const read = (chunk) => { for (const c of chunk) { if (c === '\r' || c === '\n') return end(() => done(text.trim())); if (c === '\u0003') return end(() => stop(new Error('stopped; nothing was stored'))); if (c === '\u007f') text = text.slice(0, -1); else if (c >= ' ') text += c; } };
    input.on('data', read);
  });
}

async function main([command, name]) {
  const out = JSON.parse(readFileSync(join(STATE, 'outputs.json'), 'utf8')), get = (k) => out[k]?.value;
  const az = (...a) => execFileSync('az', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
  const settings = Object.fromEntries(readFileSync(join(STATE, 'settings.env'), 'utf8').split('\n').map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]));
  const sub = az('account', 'show', '--subscription', settings.SUBSCRIPTION, '--query', 'id', '-o', 'tsv'), rg = settings.RG;
  const token = az('account', 'get-access-token', '--subscription', sub, '--query', 'accessToken', '-o', 'tsv');
  const arm = async (method, path, version, body) => {
    const r = await fetch(`https://management.azure.com/subscriptions/${sub}/resourceGroups/${rg}/providers/${path}?api-version=${version}`, { method, signal: AbortSignal.timeout(60_000), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, body: j, why: j?.error?.code ?? `HTTP ${r.status}` };
  };
  const vault = get('vaultName'), app = get('functionAppName');
  if (!vault) throw new Error('this install has no vault. Put KEY_VAULT=true in demo.env and run ./scripts/up.sh');
  const seen = (s) => arm('GET', `Microsoft.Web/sites/${app}/config/configreferences/appsettings/${s.setting}`, '2022-03-01');
  const readable = (r) => (r.ok ? r.body?.properties?.status ?? 'unknown' : r.why);

  if (command === 'set') {
    const s = SECRETS.find((x) => x.name === name);
    if (!s) throw new Error(`no secret called "${name ?? ''}". There is: ${SECRETS.map((x) => x.name).join(', ')}`);
    console.log(`${s.name}, in vault ${vault}\n  for: ${s.for}\n  get it: ${s.get_it}`);
    const value = await ask('Paste the value (it will not show), then press Return: '), no = refuse(s, value);
    if (no) throw new Error(`not stored: ${no}`);
    const id = `Microsoft.Resources/deployments/secret-${s.name}`;
    let r = await arm('PUT', id, '2021-04-01', deployment(vault, s.name, value));
    for (let i = 0; r.ok && /Accepted|Running/.test(r.body?.properties?.provisioningState ?? '') && i < 40; i++) { await new Promise((f) => setTimeout(f, 2000)); r = await arm('GET', id, '2021-04-01'); }
    if (!r.ok || r.body?.properties?.provisioningState !== 'Succeeded') throw new Error(`Azure didn't store it (${r.body?.properties?.error?.code ?? r.why}). Your account needs Contributor on the resource group.`);
    console.log('stored');
    const told = await arm('POST', `Microsoft.Web/sites/${app}/config/configreferences/appsettings/refresh`, '2022-03-01');
    console.log(told.ok ? 'the app was told to read it again' : `the app will read it within a day (asking it to do so now failed: ${told.why})`);
    await new Promise((f) => setTimeout(f, 5000));
    console.log(`the app's view of it: ${readable(await seen(s))}`);
    return;
  }
  if (command) throw new Error('use: node scripts/secrets.mjs [set <name>]');
  for (const s of SECRETS) {
    const [stored, view] = await Promise.all([arm('GET', `Microsoft.KeyVault/vaults/${vault}/secrets/${s.name}`, '2023-07-01'), seen(s)]);
    const since = stored.body?.properties?.attributes?.updated;
    console.log(`${s.name}\n  stored: ${stored.ok ? `yes, last changed ${since ? new Date(since * 1000).toISOString().slice(0, 10) : 'unknown'}` : stored.status === 404 ? 'no' : stored.why}\n  the app's view (${s.setting}): ${readable(view)}\n  for: ${s.for}\n  get it: ${s.get_it}`);
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
