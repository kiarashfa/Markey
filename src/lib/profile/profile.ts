/**
 * The visitor's profile: a name and a picture, kept in this browser and carried in the save file
 * (so cloud save brings it to other devices). Markey has no accounts: the save file is the key.
 *
 * Small on purpose: the site header imports it on every page to draw the profile circle, so it
 * knows nothing about the garage, the cloud code or the schema library.
 *
 * The picture is one of three things:
 *  - a photo of a car on this site, or one the visitor uploaded, cropped to a small round
 *    image (`picture`, a data: URL of about 5 to 15 KB, see `picture.ts`), or
 *  - initials on a colour (`letters` and `tint`; no letters means the initials of the name).
 */
import { markChanged } from '../cloud/state.ts';
import { read, remove, storageKey, write } from '../storage/index.ts';

export const TINTS = ['blue', 'teal', 'green', 'amber', 'rose', 'violet', 'slate'] as const;
export type Tint = (typeof TINTS)[number];

export const NAME_MAX = 40;
export const LETTERS_MAX = 2;
/** The longest picture kept, as the length of its data: URL. The cropper makes about 10 KB. */
export const PICTURE_MAX = 80_000;
/** Fired on the window when the profile changes in this tab (other tabs see `storage`). */
export const PROFILE_EVENT = 'markey:profile';

/** Where a picture came from, so the profile can credit a photo taken from an entry. */
export type PictureSource = { kind: 'upload' } | { kind: 'entry'; id: string; photo: number };

export interface Profile {
  name: string;
  /** A small round image as a data: URL, or null. */
  picture: string | null;
  /** Chosen initials; empty means the initials of the name. */
  letters: string;
  tint: Tint;
  source: PictureSource | null;
  /** When the profile last changed (ms). The newer profile wins when two devices meet. */
  updatedAt: number;
}

const PICTURE_RE = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
const isTint = (value: unknown): value is Tint =>
  typeof value === 'string' && (TINTS as readonly string[]).includes(value);

export const cleanLetters = (value: string): string =>
  value
    .replace(/[^\p{L}\p{N}]/gu, '')
    .slice(0, LETTERS_MAX)
    .toUpperCase();

/** "Sam Kade" is SK, "Sam" is S. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (!first) return '';
  const letters = words.length === 1 ? [first] : [first, words[1] as string];
  return cleanLetters(letters.map((word) => [...word][0] ?? '').join(''));
}

/**
 * A profile from anything (a stored value, a save file): the fields that are valid, the rest
 * dropped. Null when it is not a profile at all.
 */
export function cleanProfile(raw: unknown): Profile | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const p = raw as Record<string, unknown>;
  if (typeof p['name'] !== 'string') return null;
  const picture = p['picture'];
  const source = p['source'] as Record<string, unknown> | null | undefined;
  const entry =
    source && source['kind'] === 'entry' && typeof source['id'] === 'string'
      ? { kind: 'entry' as const, id: source['id'], photo: Number(source['photo']) || 0 }
      : null;
  const hasPicture =
    typeof picture === 'string' && picture.length <= PICTURE_MAX && PICTURE_RE.test(picture);
  return {
    name: p['name'].trim().slice(0, NAME_MAX),
    picture: hasPicture ? picture : null,
    letters: typeof p['letters'] === 'string' ? cleanLetters(p['letters']) : '',
    tint: isTint(p['tint']) ? p['tint'] : 'blue',
    source: hasPicture
      ? (entry ?? (source?.['kind'] === 'upload' ? { kind: 'upload' } : null))
      : null,
    updatedAt:
      typeof p['updatedAt'] === 'number' && Number.isFinite(p['updatedAt']) && p['updatedAt'] >= 0
        ? Math.floor(p['updatedAt'])
        : 0,
  };
}

const FEATURE = 'profile';
const VERSION = 1;
/** The localStorage key of the profile (`markey:profile:v1`), for `storage` events. */
export const PROFILE_KEY = storageKey(FEATURE, VERSION);
const isProfile = (value: unknown): value is Profile => cleanProfile(value) !== null;

export function readProfile(): Profile | null {
  const stored = read(FEATURE, VERSION, isProfile);
  return stored.ok ? cleanProfile(stored.data) : null;
}

/** Writes the profile without telling anyone (what a save brings in; the caller announces it). */
export const writeProfileQuietly = (profile: Profile): boolean =>
  write(FEATURE, VERSION, profile).ok;

/** Writes the profile, tells this tab and the cloud code, and returns whether it was stored. */
export function writeProfile(profile: Profile): boolean {
  const stored = write(FEATURE, VERSION, profile).ok;
  if (stored) {
    dispatchEvent(new CustomEvent(PROFILE_EVENT));
    markChanged();
  }
  return stored;
}

/** Changes some fields of the profile (making one if there is none) and stamps the time. */
export function updateProfile(patch: Partial<Omit<Profile, 'updatedAt'>>): boolean {
  const base: Profile = readProfile() ?? {
    name: '',
    picture: null,
    letters: '',
    tint: 'blue',
    source: null,
    updatedAt: 0,
  };
  return writeProfile({ ...base, ...patch, updatedAt: Math.max(Date.now(), base.updatedAt + 1) });
}

/** Removes the profile from this browser (sign out). Does not mark anything as changed. */
export function clearProfile(): void {
  remove(FEATURE, VERSION);
  dispatchEvent(new CustomEvent(PROFILE_EVENT));
}

export type AvatarKind = 'picture' | 'initials' | undefined;

export function avatarKind(
  profile: Pick<Profile, 'picture' | 'name' | 'letters'> | null,
): AvatarKind {
  if (!profile) return undefined;
  if (profile.picture) return 'picture';
  return profile.letters || initialsOf(profile.name) ? 'initials' : undefined;
}

export const lettersOf = (profile: Pick<Profile, 'name' | 'letters'>): string =>
  profile.letters || initialsOf(profile.name);

/**
 * Draws the profile into a `.avatar` element (the header's circle): the picture, the initials on
 * their colour, or nothing, which leaves the person icon that is already in the markup.
 */
export function paintAvatar(el: HTMLElement, profile: Profile | null): void {
  el.querySelector('.avatar-img, .avatar-glyph')?.remove();
  const kind = avatarKind(profile);
  if (!profile || !kind) {
    delete el.dataset['kind'];
    delete el.dataset['tint'];
    return;
  }
  el.dataset['kind'] = kind;
  if (kind === 'picture') {
    delete el.dataset['tint'];
    const img = document.createElement('img');
    img.className = 'avatar-img';
    img.alt = '';
    img.src = profile.picture as string;
    el.append(img);
  } else {
    el.dataset['tint'] = profile.tint;
    const span = document.createElement('span');
    span.className = 'avatar-glyph';
    span.textContent = lettersOf(profile);
    el.append(span);
  }
}

/** Calls `fn` when the profile changes, here or in another tab. Returns the way to stop. */
export function onProfileChange(fn: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === PROFILE_KEY) fn();
  };
  addEventListener(PROFILE_EVENT, fn);
  addEventListener('storage', onStorage);
  return () => {
    removeEventListener(PROFILE_EVENT, fn);
    removeEventListener('storage', onStorage);
  };
}
