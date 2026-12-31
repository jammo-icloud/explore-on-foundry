import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapboxAccess, mapboxConfigured, SCOPES, TOKEN_MINUTES } from '../src/lib/mapbox-token';

// Made up here: no real token is ever in this repository.
const secret = (user: string) => `sk.${Buffer.from(JSON.stringify({ u: user, a: 'test' })).toString('base64url')}.not-a-signature`;
const NOW = new Date('2026-12-31T12:00:00Z'), later = (min: number) => new Date(NOW.getTime() + min * 60_000);
const env = (user: string) => ({ MAPBOX_SECRET_TOKEN: secret(user) }) as NodeJS.ProcessEnv;
function fake(status = 200, body: unknown = { token: 'tk.temporary.x' }) {
  const calls: Array<{ url: URL; init: RequestInit }> = [];
  const fn = (async (url: string, init: RequestInit) => { calls.push({ url: new URL(url), init }); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
  return { fn, calls };
}

test('without a secret, or with an unresolved Key Vault reference, there is no Mapbox token and nothing is asked', async () => {
  const f = fake();
  for (const v of [undefined, '', ' ', '@Microsoft.KeyVault(SecretUri=https://example.vault.azure.net/secrets/mapbox)', '@Microsoft.KeyVault(VaultName=example;SecretName=mapbox)']) {
    const e = { MAPBOX_SECRET_TOKEN: v } as NodeJS.ProcessEnv;
    assert.equal(await mapboxAccess(NOW, e, f.fn), null); assert.equal(mapboxConfigured(e), false);
  }
  assert.equal(f.calls.length, 0);
});

test('a temporary token is short, can only read, and is minted for the secret\'s own account', async () => {
  const f = fake(), got = await mapboxAccess(NOW, env('ann'), f.fn), { url, init } = f.calls[0], sent = JSON.parse(String(init.body));
  assert.deepEqual(got, { token: 'tk.temporary.x', expires_at: later(TOKEN_MINUTES).toISOString() });
  assert.equal(url.origin + url.pathname, 'https://api.mapbox.com/tokens/v2/ann'); assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'error');
  assert.deepEqual(sent, { expires: later(TOKEN_MINUTES).toISOString(), scopes: SCOPES });
  assert.ok(TOKEN_MINUTES <= 60); assert.ok(SCOPES.every((s) => s.endsWith(':read')));
});

test('a token is reused until five minutes before it ends, and calls that arrive together ask once', async () => {
  const f = fake();
  await Promise.all([mapboxAccess(NOW, env('bob'), f.fn), mapboxAccess(NOW, env('bob'), f.fn)]);
  await mapboxAccess(later(TOKEN_MINUTES - 6), env('bob'), f.fn); assert.equal(f.calls.length, 1);
  await mapboxAccess(later(TOKEN_MINUTES - 5), env('bob'), f.fn); assert.equal(f.calls.length, 2);
});

test('no error or log carries the secret, and a failure is not remembered', async () => {
  const e = env('cat'), key = e.MAPBOX_SECRET_TOKEN!, said: string[] = [], real = { ...console };
  for (const k of ['log', 'info', 'warn', 'error', 'debug'] as const) console[k] = (...a: unknown[]) => { said.push(a.join(' ')); };
  try {
    const throws = (async (url: string) => { throw new Error(`failed: ${url}`); }) as unknown as typeof fetch;
    for (const f of [throws, fake(401, { message: key }).fn, fake(422).fn, fake(200, {}).fn, fake(200, { token: key }).fn]) {
      const err = await mapboxAccess(NOW, e, f).then(() => null, (x: Error) => x);
      assert.ok(err); assert.ok(!`${err.message}${err.stack}${String(err.cause)}`.includes(key));
    }
  } finally { Object.assign(console, real); }
  assert.deepEqual(said, []);
  assert.equal((await mapboxAccess(NOW, e, fake().fn))?.token, 'tk.temporary.x');
});

test('a public token or nonsense is refused before anything is sent', async () => {
  const f = fake();
  for (const bad of [secret('dan').replace('sk.', 'pk.'), 'sk.%%%', 'nonsense']) await assert.rejects(mapboxAccess(NOW, { MAPBOX_SECRET_TOKEN: bad } as NodeJS.ProcessEnv, f.fn), (x: Error) => /not a Mapbox secret token/.test(x.message) && !x.message.includes(bad));
  assert.equal(f.calls.length, 0);
});
