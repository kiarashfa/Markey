/**
 * Reads and writes the save (profile and garage) in this browser. The glue between the pure save
 * functions (`save.ts`) and the stores; the cloud adapter and the profile page both use it.
 */
import { markChanged } from '../cloud/state.ts';
import { GARAGE_FEATURE, GARAGE_VERSION, isGarage } from '../garage/model.ts';
import { GARAGE_REPLACED_EVENT } from '../garage/sync.ts';
import { read, write } from '../storage/index.ts';
import { PROFILE_EVENT, readProfile, writeProfileQuietly } from './profile.ts';
import type { SaveData } from './save.ts';

export function readLocalGarage() {
  const stored = read(GARAGE_FEATURE, GARAGE_VERSION, isGarage);
  return stored.ok ? stored.data : null;
}

export const readLocalSave = (): SaveData => ({
  profile: readProfile(),
  garage: readLocalGarage(),
});

/**
 * Writes a save into this browser. `changed: false` is for what the cloud just brought in (it
 * must not look like a new change); a visitor's own action passes `true`. Returns false when the
 * browser refused to store it.
 */
export function writeLocalSave(save: SaveData, { changed }: { changed: boolean }): boolean {
  if (save.garage && !write(GARAGE_FEATURE, GARAGE_VERSION, save.garage).ok) return false;
  if (save.profile && !writeProfileQuietly(save.profile)) return false;
  dispatchEvent(new CustomEvent(GARAGE_REPLACED_EVENT));
  dispatchEvent(new CustomEvent(PROFILE_EVENT));
  if (changed) markChanged();
  return true;
}
