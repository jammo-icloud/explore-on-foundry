import type { HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';

const deployed = () => Boolean(process.env.WEBSITE_SITE_NAME);
const authOn = () => String(process.env.WEBSITE_AUTH_ENABLED ?? '').toLowerCase() === 'true';

/** Refuse, rather than run open, when App Service authentication isn't in front of this app. */
export function refuse(req: HttpRequest, c: InvocationContext): HttpResponseInit | null {
  if (!deployed()) return null;
  if (!authOn()) {
    c.error('refused: App Service authentication is not on for this app');
    return { status: 503, jsonBody: { error: 'authentication_not_configured' } };
  }
  return req.headers.get('x-ms-client-principal-id') ? null : { status: 401, jsonBody: { error: 'unauthenticated' } };
}
