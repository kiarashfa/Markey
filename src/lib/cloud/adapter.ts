// What this app saves to the cloud and how a cloud copy is merged in: the save (lib/profile/save.ts),
// which holds the profile and My Garage in one file. Loaded on demand with the cloud code.

import { readLocalSave, writeLocalSave } from '../profile/io.ts';
import { EMPTY_SAVE, buildSave, mergeSave, parseSave } from '../profile/save.ts';
import { CloudError } from './errors.ts';
import type { CloudAdapter } from './types.ts';

/** The summary is the text for the visitor: "2 new cars, 1 updated and your profile". */
export const adapter: CloudAdapter<string> = {
  exportText() {
    const save = readLocalSave();
    return save.profile || save.garage ? buildSave(save) : null;
  },
  importText(text, mode) {
    const remote = parseSave(text);
    if (!remote.ok) throw new CloudError('unreadable', { params: { reason: remote.reason } });

    const merged = mergeSave(mode === 'replace' ? EMPTY_SAVE : readLocalSave(), remote, Date.now());
    if (!writeLocalSave(merged, { changed: false })) throw new CloudError('storage');
    return { imported: merged.summary, localAhead: merged.localAhead };
  },
};
