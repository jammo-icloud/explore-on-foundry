// The sign-in guard, through the endpoints as they are registered: deployed without a sign-in in front, nothing answers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app, type HttpHandler } from '@azure/functions';

process.env.STORAGE_ACCOUNT ??= 'nothing'; // never called: each request below is turned away first
const handlers: Record<string, HttpHandler> = {};
(app as any).http = (name: string, o: { handler: HttpHandler }) => { handlers[name] = o.handler; };
const load = async () => { await import('../src/functions/mcp'); await import('../src/functions/store'); };

const SETTINGS = ['WEBSITE_SITE_NAME', 'WEBSITE_AUTH_ENABLED'] as const;
/** What one endpoint says to a request that no tool would act on. */
async function ask(name: string, settings: Array<string | undefined>, headers: Record<string, string> = {}) {
  const before = SETTINGS.map((k) => process.env[k]), set = (v: Array<string | undefined>) => SETTINGS.forEach((k, i) => { if (v[i] === undefined) delete process.env[k]; else process.env[k] = v[i]; });
  const errors: string[] = []; set(settings);
  try {
    const method = name === 'mcp' ? 'GET' : 'PUT', r: any = await handlers[name]({ method, url: 'https://x/api', headers: new Headers(headers), params: {}, query: new URLSearchParams() } as any, { log() {}, warn() {}, error: (m: string) => { errors.push(m); } } as any);
    return { status: r.status, body: r.jsonBody, errors };
  } finally { set(before); }
}

test('deployed without authentication in front, every endpoint refuses; with it, only a signed-in caller gets in', async () => {
  await load(); assert.deepEqual(Object.keys(handlers).sort(), ['mcp', 'store']);
  const someone = { 'x-ms-client-principal-id': 'ann' }, past = { mcp: 405, store: 403 } as Record<string, number>; // what each says once past the guard
  for (const name of Object.keys(handlers)) {
    for (const off of [undefined, '', 'false']) {
      const r = await ask(name, ['app', off], someone); assert.deepEqual([r.status, r.body.error], [503, 'authentication_not_configured'], `${name}, ${off}: a header proves nothing when nothing checks it`); assert.match(r.errors.join(), /not on for this app/);
    }
    const nobody = await ask(name, ['app', 'True']); assert.deepEqual([nobody.status, nobody.body.error], [401, 'unauthenticated'], name);
    assert.equal((await ask(name, ['app', 'True'], someone)).status, past[name], name);
    assert.equal((await ask(name, [undefined, undefined])).status, past[name], `${name}: on a developer's own machine there is no guard`);
  }
});
