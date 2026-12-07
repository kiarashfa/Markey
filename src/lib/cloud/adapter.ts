// What this app saves to the cloud and how a cloud copy is merged in: My Garage. The cloud file
// is the garage's own full backup format (lib/garage/model.ts), so it can also be read by hand.
// The merge rule is in lib/garage/sync.ts. Loaded on demand with the cloud code.

import {
  GARAGE_FEATURE,
  GARAGE_VERSION,
  fromExportedFile,
  isGarage,
  toBackupFile,
} from '../garage/model.ts';
import { GARAGE_REPLACED_EVENT, describeMerge, mergeGarage } from '../garage/sync.ts';
import { read, write } from '../storage/index.ts';
import { CloudError } from './errors.ts';
import type { CloudAdapter } from './types.ts';

const readLocal = () => {
  const stored = read(GARAGE_FEATURE, GARAGE_VERSION, isGarage);
  return stored.ok ? stored.data : null;
};

/** The summary is the text for the visitor: "2 new cars, 1 updated". */
export const adapter: CloudAdapter<string> = {
  exportText() {
    const garage = readLocal();
    return garage ? JSON.stringify(toBackupFile(garage)) : null;
  },
  importText(text, mode) {
    let parsed;
    try {
      parsed = fromExportedFile(JSON.parse(text));
    } catch {
      parsed = null;
    }
    if (!parsed?.ok) throw new CloudError('unreadable', { params: { reason: 'not a garage' } });

    const merged = mergeGarage(mode === 'replace' ? null : readLocal(), parsed.garage, Date.now());
    if (!write(GARAGE_FEATURE, GARAGE_VERSION, merged.garage).ok) throw new CloudError('storage');
    dispatchEvent(new CustomEvent(GARAGE_REPLACED_EVENT));
    const cars = merged.garage.entries.length;
    const imported =
      mode === 'replace' ? `${cars} ${cars === 1 ? 'car' : 'cars'}` : describeMerge(merged);
    return { imported, localAhead: merged.localAhead };
  },
};
