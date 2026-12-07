// Cloud save, shared core. Identical in every repo (source of truth: Repo Organizer, cloud-core/src).
// What every page needs to know about the cloud connection without loading the cloud code: whether
// a provider is connected and whether this browser holds changes the cloud does not have yet. It
// lives in this browser's localStorage only. Small on purpose: the site header imports it.

import { PROVIDERS, type CloudConfig, type CloudDot, type CloudState } from './types.ts';

export function createLocalState(config: CloudConfig) {
  const { keys, events } = config;

  function readJson<T>(key: string): T | null {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  function writeJson(key: string, value: unknown): void {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Storage can be blocked: the connection then lasts for this page only.
    }
  }

  /** The connection kept here, or null. */
  function cloudState(): CloudState | null {
    const s = readJson<CloudState>(keys.cloud);
    // `rev` tells a connection of this shape from an older version's (which may share a provider name).
    if (
      s &&
      typeof s === 'object' &&
      typeof s.provider === 'string' &&
      s.provider in PROVIDERS &&
      'rev' in s
    ) {
      // Older versions kept savedAt as milliseconds.
      return typeof s.savedAt === 'number'
        ? { ...s, savedAt: new Date(s.savedAt as number).toISOString() }
        : s;
    }
    const older = config.legacy?.() ?? null;
    if (older) writeJson(keys.cloud, older);
    return older;
  }

  function writeCloudState(s: CloudState | null): void {
    writeJson(keys.cloud, s);
  }

  /** When this browser last changed anything that goes into the save (ms), 0 when never. */
  function changedAt(): number {
    return config.changedAt
      ? config.changedAt()
      : Date.parse(readJson<string>(keys.changed) ?? '') || 0;
  }

  /** Records that the saved data changed in this browser, and tells this tab (other tabs see storage). */
  function markChanged(): void {
    writeJson(keys.changed, new Date().toISOString());
    dispatchEvent(new CustomEvent(events.changed));
  }

  /** True when this browser holds changes that are not in the cloud save yet. */
  function unsaved(s: CloudState | null = cloudState()): boolean {
    return !!s && s.linked !== false && changedAt() > (s.savedAt ? Date.parse(s.savedAt) : 0);
  }

  function cloudDot(s: CloudState | null = cloudState()): CloudDot {
    if (!s || s.linked === false) return null;
    if (s.problem === 'auth') return 'auth';
    return unsaved(s) || s.problem === 'error' ? 'pending' : 'saved';
  }

  /** Calls `fn` when the cloud state or the changed marker moves, here or in another tab. */
  function onCloudChange(fn: () => void): () => void {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === keys.cloud || event.key === keys.changed) fn();
    };
    addEventListener(events.changed, fn);
    addEventListener(events.cloud, fn);
    addEventListener('storage', onStorage);
    return () => {
      removeEventListener(events.changed, fn);
      removeEventListener(events.cloud, fn);
      removeEventListener('storage', onStorage);
    };
  }

  return { cloudState, writeCloudState, changedAt, markChanged, unsaved, cloudDot, onCloudChange };
}
