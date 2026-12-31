/**
 * Temporary Mapbox tokens for the map page.
 *
 * The page needs a token to draw, and a token in a page can be copied. Mapbox can tie a token to a web address,
 * but Copilot sends no referrer for it to check, and temporary tokens can't be tied to one at all. So the page gets:
 * - a temporary token, valid for TOKEN_MINUTES (Mapbox allows 60 at most). It can't be revoked, so it is short;
 * - only SCOPES, both read-only: enough to draw a map, not to list, change or upload anything.
 *
 * MAPBOX_SECRET_TOKEN mints them and never leaves the server. It needs `tokens:write` plus SCOPES, and nothing else.
 * It comes from Key Vault. A reference Azure couldn't resolve arrives as its own text, and counts as not set.
 * Mapbox takes it in the query string, so no error here repeats an address, a cause or a reply.
 * https://docs.mapbox.com/api/accounts/tokens/#create-a-temporary-token
 */
export const TOKEN_MINUTES = 30;
export const SCOPES = ['styles:read', 'fonts:read'];
export interface MapboxAccess { token: string; expires_at: string }

let cached: { secret: string; access: MapboxAccess } | null = null;
let asking: { secret: string; access: Promise<MapboxAccess> } | null = null;

const secretOf = (env: NodeJS.ProcessEnv): string | null => { const s = env.MAPBOX_SECRET_TOKEN?.trim(); return s && !/^@Microsoft\.KeyVault\(/i.test(s) ? s : null; };
export const mapboxConfigured = (env = process.env): boolean => secretOf(env) !== null;

/** The account a token belongs to, which the address needs. It is in the token's readable middle part. */
function accountOf(secret: string): string {
  const [kind, body] = secret.split('.');
  let u: unknown;
  if (kind === 'sk' && body) try { u = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')).u; } catch { /* said below, without the token */ }
  if (typeof u !== 'string' || !u) throw new Error('MAPBOX_SECRET_TOKEN is not a Mapbox secret token (they start with sk.)');
  return u;
}

async function mint(secret: string, now: Date, fetchFn: typeof fetch): Promise<MapboxAccess> {
  const expires_at = new Date(now.getTime() + TOKEN_MINUTES * 60_000).toISOString();
  const url = `https://api.mapbox.com/tokens/v2/${encodeURIComponent(accountOf(secret))}?access_token=${encodeURIComponent(secret)}`;
  let res: Response;
  try {
    res = await fetchFn(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ expires: expires_at, scopes: SCOPES }) });
  } catch { throw new Error('Mapbox could not be reached for a temporary token'); }
  if (!res.ok) throw new Error(`Mapbox refused a temporary token (${res.status})${res.status === 401 || res.status === 404 ? ': check MAPBOX_SECRET_TOKEN and that it has tokens:write' : res.status === 422 ? `: it also needs ${SCOPES.join(' and ')}` : ''}`);
  const token = ((await res.json().catch(() => null)) as { token?: unknown } | null)?.token;
  // Anything but a temporary token must not reach a page.
  if (typeof token !== 'string' || !token.startsWith('tk.')) throw new Error('Mapbox did not return a temporary token');
  return { token, expires_at };
}

/** Null when no secret is set, so the page uses Leaflet. Throws, without the secret, when Mapbox refuses. */
export async function mapboxAccess(now = new Date(), env = process.env, fetchFn: typeof fetch = fetch): Promise<MapboxAccess | null> {
  const secret = secretOf(env);
  if (!secret) return null;
  // Reuse a token while it has more than five minutes left, and ask once for calls that arrive together.
  if (cached?.secret === secret && Date.parse(cached.access.expires_at) - now.getTime() > 5 * 60_000) return cached.access;
  if (asking?.secret === secret) return asking.access;
  const mine = { secret, access: mint(secret, now, fetchFn) };
  asking = mine;
  try { const access = await mine.access; cached = { secret, access }; return access; } finally { if (asking === mine) asking = null; }
}
