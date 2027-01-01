// Which install the scripts act on. Without INSTALL it is the one in .deploy/. INSTALL=demo is the one in
// .deploy-demo/, with its settings in demo.demo.env (scripts/_common.sh).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const name = process.env.INSTALL || '';
if (name && !/^[a-z0-9-]{1,20}$/.test(name)) throw new Error(`INSTALL must be lower-case letters, digits and dashes, not '${name}'`);
export const STATE = join(dirname(fileURLToPath(import.meta.url)), '..', name ? `.deploy-${name}` : '.deploy');
/** A value up.sh saved for this install. */
export function saved(key) {
  const f = join(STATE, 'settings.env');
  return existsSync(f) ? readFileSync(f, 'utf8').match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1] : undefined;
}
