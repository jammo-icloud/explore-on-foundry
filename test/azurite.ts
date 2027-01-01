import { TableClient } from '@azure/data-tables';

/** How to reach the storage emulator. scripts/test.mjs starts one and passes its address in AZURITE; AZURITE=1 means one that already runs on the usual ports. */
const at = process.env.AZURITE;
export const DEV = at && at !== '1' ? at : 'UseDevelopmentStorage=true';
export const skip = !at && 'AZURITE is not set';
/** A table there. It is on this machine, so plain http is allowed. */
export const devTable = (name: string) => TableClient.fromConnectionString(DEV, name, { allowInsecureConnection: true });
