/** Mapbox starts its workers from its own code, turned back into text. Rewriting that code for older browsers adds helpers the workers can't see, so leave it as it is. */
import type { UserConfig } from 'vite';

const config: UserConfig = { build: { target: 'es2022' } };
export default config;
