// Cloud save, shared core. Identical in every repo (source of truth: Repo Organizer, cloud-core/src).
// Types only, plus the provider names. Per-repo parts are config.ts and adapter.ts.

import type { CloudError } from './errors.ts';

export const PROVIDERS = { google: 'Google Drive', dropbox: 'Dropbox' } as const;
export type Provider = keyof typeof PROVIDERS;

/** Problems, as codes. errors.ts has the English text; apps with translations map the codes. */
export type CloudCode =
  | 'gisLoad'
  | 'gisStart'
  | 'googleUnfinished'
  | 'googleScope'
  | 'popupClosed'
  | 'popupBlocked'
  | 'googleAgain'
  | 'googleClick'
  | 'dropboxAgain'
  | 'wrongAccount'
  | 'http'
  | 'offline'
  | 'conflict'
  | 'storage'
  | 'denied'
  | 'dropboxUnfinished'
  | 'foreign'
  | 'expired'
  | 'unreadable'
  | 'tooBig'
  | 'missing'
  | 'failed';

export type CloudParams = Record<string, string | number>;

export interface Account {
  name: string;
  email: string;
  /**
   * The provider's own account id (Dropbox `account_id`). An email is not unique, so this is what
   * tells two accounts apart. Absent in links made before it was stored (filled in on the next sync).
   */
  id?: string;
}

/** The cloud connection, kept in this browser's localStorage only (never in the save file). */
export interface CloudState {
  provider: Provider;
  account: Account | null;
  /** When the data last uploaded was gathered (ISO), or null before the first save. */
  savedAt: string | null;
  /** The cloud file's version as last seen here. */
  rev: string | null;
  /** Google Drive file id. */
  file: string | null;
  /** The cloud file's name when it is not config.fileName (apps with one file per profile). */
  name?: string | null;
  token: { access: string; expires: number } | null;
  /** Dropbox refresh token. */
  refresh: string | null;
  /** When this browser last finished a sync (ISO), for display. */
  syncedAt?: string | null;
  /** The last save failed: 'auth' needs a click to sign in again; 'error' will be retried. */
  problem?: 'auth' | 'error' | null;
  /** false while signed in but not yet linked to a file (the visitor picks the file first). */
  linked?: boolean;
}

/** 'saved', 'pending' (changes waiting), 'auth' (needs a click) or null without a cloud. */
export type CloudDot = 'saved' | 'pending' | 'auth' | null;

/** A file in the provider's app folder. */
export interface RemoteFile {
  /** Google Drive file id, or Dropbox file id. */
  id?: string;
  name: string;
  /** Version tag: Google's content checksum, Dropbox's revision. */
  rev: string;
  modifiedAt?: string;
  /** Google Drive appProperties the app attached when it created the file. */
  props?: Record<string, string>;
}

export type SyncStatus =
  | { state: 'idle' }
  | { state: 'saving' }
  | { state: 'saved'; at: number }
  | { state: 'auth' | 'error'; error: CloudError };

/** What a sync brought in from the cloud (the adapter's own summary), plus sign-in extras. */
export interface SyncResult<S> {
  imported: S | null;
  /** The account that signed in (after a connect). */
  account?: Account | null;
  /** What connectDropbox() was given; it comes back after the round trip to Dropbox. */
  context?: unknown;
}

export type ImportMode = 'merge' | 'replace';

/** What the app saves and how it merges. The only part of the core that knows the app's data. */
export interface CloudAdapter<S> {
  /** Writes edits still waiting in memory to storage, so a sync sees them (optional). */
  flush?(): Promise<void> | void;
  /** The text to upload, read as the data is now, or null when there is nothing to save yet. */
  exportText(): Promise<string | null> | string | null;
  /**
   * Brings cloud text into this browser. 'merge' keeps both sides (newer edits win), 'replace'
   * makes this browser equal to the cloud. `localAhead` says this browser still has something
   * the cloud text lacked (default true: the merged result is uploaded). Does not mark the data
   * as changed. Throws CloudError('unreadable') or CloudError('tooBig') when the text is unusable.
   */
  importText(
    text: string,
    mode: ImportMode,
  ):
    | Promise<{ imported: S | null; localAhead?: boolean }>
    | { imported: S | null; localAhead?: boolean };
  /** Called after a sync with the text both sides now agree on (for three-way merges). */
  synced?(agreed: string): void;
  /** Called after a visitor connected (and the first sync ran), with the account that signed in. */
  connected?(account: Account | null): Promise<void> | void;
  /** Called when the connection is forgotten here. */
  unlinked?(): void;
  /** Google Drive appProperties for a new file (for example the profile name). */
  fileProps?(): Record<string, string> | undefined;
}

export interface CloudConfig {
  /** The save file's name in the cloud. Never rename it: saves already there would be lost. */
  fileName: string;
  /** Apps with one file per profile: the start of those file names, for list(). */
  filePrefix?: string;
  /** localStorage keys. Keep existing values so connected visitors stay connected. */
  keys: { cloud: string; changed: string; pkce: string };
  /** Events fired on window in this tab. */
  events: { cloud: string; changed: string };
  googleClientId: string;
  dropboxAppKey: string;
  /** Must match a redirect URI registered with the Dropbox app exactly. */
  redirectUri: () => string;
  /** Largest save the cloud accepts, in characters. */
  maxBytes?: number;
  autosave?: { debounceMs?: number; maxWaitMs?: number; recheckMs?: number };
  /** When changes are tracked elsewhere than keys.changed, this says when the data last changed. */
  changedAt?: () => number;
  /** Reads a connection saved by an older version of the app (once; the result is stored). */
  legacy?: () => CloudState | null;
}
