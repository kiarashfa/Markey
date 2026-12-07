/**
 * The save: the one file that holds everything of the visitor's, which is what cloud save keeps
 * and what "Download save file" gives. Markey has no accounts, so this file is the key: open it
 * (or connect the cloud that holds it) on another device and the profile and the garage are back.
 *
 *   { kind: 'markey-save', version: 1, savedAt, profile, garage }
 *
 * `parseSave` also reads the files My Garage's backup and share buttons write (before there was
 * a profile), so no file the site ever gave out stops opening.
 *
 * Pure functions: the stores and the cloud code call these. The merge rule for the garage is in
 * `lib/garage/sync.ts`; the profile's rule is the simple one: the newer profile wins.
 */
import { fromExportedFile, isGarage, type Garage } from '../garage/model.ts';
import { describeMerge, mergeGarage } from '../garage/sync.ts';
import { cleanProfile, type Profile } from './profile.ts';

export const SAVE_KIND = 'markey-save';
export const SAVE_VERSION = 1;
/** The largest save file this page will open (bytes). Garages are a few KB; this is a guard. */
export const MAX_SAVE_BYTES = 8 * 1024 * 1024;

export interface SaveData {
  profile: Profile | null;
  garage: Garage | null;
}

export const EMPTY_SAVE: SaveData = { profile: null, garage: null };

/** True when there is anything of the visitor's here (a profile, or an garage with entries). */
export const hasWork = (save: SaveData): boolean =>
  !!save.profile || (save.garage?.entries.length ?? 0) > 0;

export function buildSave(save: SaveData, now: Date = new Date()): string {
  return JSON.stringify(
    {
      kind: SAVE_KIND,
      version: SAVE_VERSION,
      savedAt: now.toISOString(),
      profile: save.profile,
      garage: save.garage,
    },
    null,
    2,
  );
}

export type ParsedSave = ({ ok: true; legacy: boolean } & SaveData) | { ok: false; reason: string };

export function parseSave(text: string): ParsedSave {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'That file is not a Markey save file.' };
  }
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, reason: 'That file is not a Markey save file.' };
  }
  const file = raw as Record<string, unknown>;

  if (file['kind'] === SAVE_KIND) {
    if (file['version'] !== SAVE_VERSION) {
      return { ok: false, reason: 'That save file was made by a different version of Markey.' };
    }
    const garage = file['garage'] == null ? null : isGarage(file['garage']) ? file['garage'] : null;
    if (file['garage'] != null && !garage) {
      return { ok: false, reason: 'The garage in that save file could not be read.' };
    }
    return { ok: true, legacy: false, profile: cleanProfile(file['profile']), garage };
  }

  // A backup or a share file from My Garage: the garage on its own.
  const exported = fromExportedFile(raw);
  if (exported.ok) return { ok: true, legacy: true, profile: null, garage: exported.garage };
  return { ok: false, reason: 'That file is not a Markey save file.' };
}

export interface SaveMerge extends SaveData {
  /** What came in, for the visitor ("2 new cars and your profile"), or null when nothing did. */
  summary: string | null;
  /** This side holds something the other side lacks, so the result is worth uploading. */
  localAhead: boolean;
  /** Cars that did not fit in 50 bays. */
  overflow: number;
}

/**
 * Brings the cloud's (or a file's) save into this browser's. Nothing is lost: the armories are
 * merged car by car, and the newer profile wins (the other one is only replaced, never mixed).
 * `now` stamps cars that had to move to another bay.
 */
export function mergeSave(local: SaveData, remote: SaveData, now: number): SaveMerge {
  let profile = local.profile;
  let profileCameIn = false;
  if (remote.profile && (!local.profile || remote.profile.updatedAt > local.profile.updatedAt)) {
    profile = remote.profile;
    profileCameIn = true;
  }
  const profileAhead =
    !!local.profile && (!remote.profile || local.profile.updatedAt > remote.profile.updatedAt);

  let garage = local.garage;
  let garageText: string | null = null;
  let garageAhead = false;
  let overflow = 0;
  if (remote.garage) {
    const merged = mergeGarage(local.garage, remote.garage, now);
    garage = merged.garage;
    garageText = describeMerge(merged);
    garageAhead = merged.localAhead;
    overflow = merged.overflow;
  } else if (local.garage) {
    garageAhead = true;
  }

  const parts = [garageText, profileCameIn ? 'your profile' : null].filter(Boolean);
  return {
    profile,
    garage,
    summary: parts.length > 0 ? parts.join(' and ') : null,
    localAhead: profileAhead || garageAhead,
    overflow,
  };
}
