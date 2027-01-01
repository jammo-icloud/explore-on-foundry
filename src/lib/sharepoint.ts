// A SharePoint or OneDrive for Business file, fetched on the signed-in user's behalf.
//
// The user's Entra token for this server (sent by Copilot, passed on by App Service
// authentication) is exchanged for a Microsoft Graph token with the on-behalf-of flow. The
// Function proves who it is with a user-assigned managed identity as a federated credential on
// its app registration, so no client secret exists anywhere. Graph then turns the sharing link
// into the file, and only if the user can open it.
//
// Settings (infra/main.bicep): ENTRA_TENANT_ID, ENTRA_APP_CLIENT_ID (the app registration),
// OBO_MI_CLIENT_ID (the user-assigned identity's client id).

import { ManagedIdentityCredential, OnBehalfOfCredential } from '@azure/identity';
import { InputError } from './usgs';

const GRAPH = 'https://graph.microsoft.com';
const MAX_BYTES = 50 * 1024 * 1024;

/** Graph's id for a sharing URL: "u!" + base64url of the URL, without padding. */
export function shareId(url: string): string {
  return 'u!' + Buffer.from(url, 'utf8').toString('base64').replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
}

/** Only links into a SharePoint tenant (sites and OneDrive for Business), over https. */
export function checkLink(raw: string): string {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw new InputError(`not a link: ${raw.slice(0, 80)}`); }
  if (u.protocol !== 'https:' || !/(^|\.)sharepoint\.com$/i.test(u.hostname)) throw new InputError(`only SharePoint or OneDrive for Business links are supported: ${u.hostname}`);
  return u.toString();
}

/** A file name safe for the inbox: the original name, without folders or odd characters. */
export function inboxName(name: string): string {
  const base = name.split(/[\\/]/).pop()!.replace(/[^\w.\- ()]/g, '_').trim();
  if (!/\.(pdf|las|ts)$/i.test(base)) throw new InputError(`only PDF files, LAS well logs and GOCAD surfaces (.ts) can be imported: ${name}`);
  return base.slice(0, 120);
}

function config(e = process.env) {
  const need = (k: string) => { const v = e[k]; if (!v) throw new Error(`${k} is not set: SharePoint import isn't configured`); return v; };
  return { tenantId: need('ENTRA_TENANT_ID'), clientId: need('ENTRA_APP_CLIENT_ID'), miClientId: need('OBO_MI_CLIENT_ID') };
}

async function graphToken(userToken: string): Promise<string> {
  const c = config();
  const mi = new ManagedIdentityCredential({ clientId: c.miClientId });
  const obo = new OnBehalfOfCredential({
    tenantId: c.tenantId, clientId: c.clientId, userAssertionToken: userToken,
    getAssertion: async () => (await mi.getToken('api://AzureADTokenExchange/.default')).token,
  });
  const t = await obo.getToken(`${GRAPH}/.default`);
  if (!t) throw new Error('no Graph token from the on-behalf-of exchange');
  return t.token;
}

export interface SharedFile { name: string; bytes: Buffer; web_url: string; size: number }

export async function fetchShared(link: string, userToken: string | null): Promise<SharedFile> {
  const url = checkLink(link);
  if (!userToken) throw new InputError('importing from SharePoint needs a signed-in user (Copilot sends one; this caller sent none)');
  const token = await graphToken(userToken);
  const meta = await fetch(`${GRAPH}/v1.0/shares/${shareId(url)}/driveItem?$select=name,size,webUrl,file`, {
    headers: { Authorization: `Bearer ${token}`, Prefer: 'redeemSharingLinkIfNecessary' },
  });
  if (meta.status === 403 || meta.status === 404) throw new InputError('that file isn\'t there, or you can\'t open it');
  if (!meta.ok) throw new Error(`Graph: HTTP ${meta.status} ${(await meta.text()).slice(0, 200)}`);
  const item = await meta.json() as { name: string; size: number; webUrl: string; file?: { mimeType?: string } };
  if (!item.file) throw new InputError(`${item.name} is a folder, not a file`);
  const name = inboxName(item.name);
  if (item.size > MAX_BYTES) throw new InputError(`${item.name} is ${Math.round(item.size / 1048576)} MB; at most 50 MB`);
  const body = await fetch(`${GRAPH}/v1.0/shares/${shareId(url)}/driveItem/content`, { headers: { Authorization: `Bearer ${token}` } });
  if (!body.ok) throw new Error(`Graph content: HTTP ${body.status}`);
  const bytes = Buffer.from(await body.arrayBuffer());
  return { name, bytes, web_url: item.webUrl, size: bytes.length };
}

export interface Kept { name: string; url: string }
/** Save files in a new folder of the user's own OneDrive, as the user. An existing folder is never written into. */
export async function saveToOneDrive(userToken: string, parent: string, folder: string, files: Array<{ name: string; type: string; bytes: Buffer }>): Promise<{ folder: Kept; files: Kept[] }> {
  const auth = { Authorization: `Bearer ${await graphToken(userToken)}` };
  const call = async (path: string, init: RequestInit) => {
    const r = await fetch(`${GRAPH}/v1.0/me/drive/${path}`, { ...init, headers: { ...auth, ...init.headers }, signal: AbortSignal.timeout(60_000) });
    if (r.status === 403 || r.status === 404) throw new InputError('your OneDrive couldn\'t be opened for saving. It may not be set up yet: open OneDrive once, then try again');
    if (r.status === 507) throw new InputError('your OneDrive is full');
    if (!r.ok) throw new Error(`Graph: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    return await r.json() as { id: string; name: string; webUrl: string };
  };
  const make = (where: string, name: string, onClash: string) => call(where, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': onClash }) });
  // "replace" on a folder that exists would empty it, so look first.
  const there = await fetch(`${GRAPH}/v1.0/me/drive/root:/${encodeURIComponent(parent)}?$select=id`, { headers: auth });
  const home = there.ok ? await there.json() as { id: string } : await make('root/children', parent, 'fail');
  const dir = await make(`items/${home.id}/children`, folder, 'rename');
  const kept: Kept[] = [];
  for (const f of files) { const i = await call(`items/${dir.id}:/${encodeURIComponent(f.name)}:/content`, { method: 'PUT', headers: { 'Content-Type': f.type }, body: new Uint8Array(f.bytes) }); kept.push({ name: i.name, url: i.webUrl }); }
  return { folder: { name: dir.name, url: dir.webUrl }, files: kept };
}
