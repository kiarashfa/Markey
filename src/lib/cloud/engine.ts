// Cloud save, shared core. Identical in every repo (source of truth: Repo Organizer, cloud-core/src).
// The sync engine. The save is kept as one file in the visitor's own Google Drive or Dropbox.
//
// A sync first checks the cloud file's version: when another device saved since this browser last
// did, that file is merged in (newer edits win) before the union is written back, so two devices
// never overwrite each other. Dropbox stays connected with a refresh token; Google gives a browser
// one-hour tokens only, so after that a save needs a click. Only the adapter knows the app's data.

import { CloudError } from './errors.ts';
import { createLocalState } from './local-state.ts';
import { createProviders } from './providers.ts';
import {
  PROVIDERS,
  type Account,
  type CloudAdapter,
  type CloudConfig,
  type CloudState,
  type ImportMode,
  type Provider,
  type RemoteFile,
  type SyncResult,
  type SyncStatus,
} from './types.ts';

export interface SyncOptions {
  /** Called from a click: an expired Google sign-in may be renewed. */
  interactive?: boolean;
  /** How the first cloud file is brought in after link(): 'replace' makes this browser equal. */
  mode?: ImportMode;
}

/**
 * True when both accounts are known and are not the same one. Ids decide when both have one; an
 * older link has only an email, which is then compared (ignoring case).
 */
function differentAccount(a: Account | null | undefined, b: Account | null | undefined): boolean {
  if (!a || !b) return false;
  if (a.id && b.id) return a.id !== b.id;
  if (a.email && b.email) return a.email.toLowerCase() !== b.email.toLowerCase();
  return false;
}

export function createCloud<S>(config: CloudConfig, adapter: CloudAdapter<S>) {
  const local = createLocalState(config);
  const { api, loadGoogle, googleToken, beginDropbox, isDropboxReturn, completeDropbox } =
    createProviders(config);
  /** Which providers this build can offer (their ids come from the build). */
  const AVAILABLE: Record<Provider, boolean> = {
    google: !!config.googleClientId,
    dropbox: !!config.dropboxAppKey,
  };
  const { debounceMs = 4000, maxWaitMs = 45_000, recheckMs = 120_000 } = config.autosave ?? {};

  let status: SyncStatus = { state: 'idle' };
  function announce(next?: SyncStatus): void {
    if (next) status = next;
    dispatchEvent(new CustomEvent(config.events.cloud, { detail: status }));
  }
  const syncStatus = (): SyncStatus => status;

  function persist(s: CloudState): void {
    local.writeCloudState(s);
    announce();
  }

  /* Connecting ------------------------------------------------------------------------------ */

  /**
   * Signs in with Google (from a click) and, unless `link` is false, syncs at once. With
   * `link: false` the visitor is only signed in; list() and link() finish the job.
   */
  async function connectGoogle({
    link = true,
    hint,
  }: { link?: boolean; hint?: string } = {}): Promise<SyncResult<S>> {
    const token = await googleToken('select_account', hint);
    return connected({ provider: 'google', token }, { link });
  }

  /** Starts the Dropbox round trip (this page is left for Dropbox's). */
  const connectDropbox = (options?: { context?: unknown; link?: boolean }): Promise<void> =>
    beginDropbox(options);

  /** On the redirect page: finishes connecting Dropbox from its answer in the address. */
  async function finishDropbox(): Promise<SyncResult<S>> {
    const back = await completeDropbox();
    return connected(
      { provider: 'dropbox', refresh: back.refresh, token: back.token },
      { link: back.link, context: back.context },
    );
  }

  async function connected(
    base: Pick<CloudState, 'provider' | 'token'> & Partial<CloudState>,
    { link, context }: { link: boolean; context?: unknown },
  ): Promise<SyncResult<S>> {
    const prev = local.cloudState();
    if (prev && prev.provider !== base.provider) await disconnect();
    const s: CloudState = {
      account: null,
      savedAt: null,
      rev: null,
      file: null,
      refresh: null,
      problem: null,
      // The same provider again (signing in anew): the file it was linked to stays.
      ...(prev?.provider === base.provider && prev.name ? { name: prev.name } : {}),
      ...(link ? {} : { linked: false }),
      ...base,
    };
    s.account = await api[s.provider].account(s).catch(() => null);
    // Signing in again must be the account this browser is linked to (an email can be shared by
    // two accounts, so the id decides). Another account would silently start a second copy there.
    if (prev?.provider === s.provider && differentAccount(prev.account, s.account)) {
      await revoke(s);
      throw new CloudError('wrongAccount', {
        auth: true,
        params: { account: prev.account?.email || prev.account?.name || '' },
      });
    }
    persist(s);
    if (!link) return { imported: null, account: s.account, context };
    const result = await sync({ interactive: true });
    markChecked();
    startAutoSave();
    await adapter.connected?.(s.account);
    return { ...result, account: s.account, context };
  }

  /** Asks the provider to end this browser's access (best effort). */
  async function revoke(s: CloudState): Promise<void> {
    await api[s.provider].revoke(s).catch(() => {});
  }

  /** Forgets the connection here and asks the provider to revoke the token. The cloud file stays. */
  async function disconnect(): Promise<void> {
    const s = local.cloudState();
    local.writeCloudState(null);
    adapter.unlinked?.();
    announce({ state: 'idle' });
    if (s) await revoke(s);
  }

  /* Files ----------------------------------------------------------------------------------- */

  /** This app's files in the connected cloud (apps with one file per profile). */
  async function list(): Promise<RemoteFile[]> {
    let s = local.cloudState();
    if (!s) throw new CloudError('failed');
    s = await api[s.provider].access(s, false);
    local.writeCloudState(s);
    return api[s.provider].list(s, config.filePrefix ?? config.fileName);
  }

  /**
   * Links the connection to the file called `name` and syncs. A file that is not there yet is
   * created from this browser; with mode 'replace' an existing file replaces what is here.
   */
  async function link(name: string, mode: ImportMode = 'merge'): Promise<SyncResult<S>> {
    const s = local.cloudState();
    if (!s) throw new CloudError('failed');
    persist({ ...s, linked: true, name, file: null, rev: null, savedAt: null, problem: null });
    const result = await sync({ interactive: true, mode });
    markChecked();
    startAutoSave();
    return result;
  }

  /* Saving ---------------------------------------------------------------------------------- */

  let running: Promise<SyncResult<S>> | null = null;

  /** Brings the cloud file and this browser together: merges the file in when another device
   * saved since this browser last did, then writes everything back if anything here is new. */
  function sync(options?: SyncOptions): Promise<SyncResult<S>> {
    running ??= withLock(() => run(options)).finally(() => (running = null));
    return running;
  }

  // One sync at a time across all tabs of this browser (they share one connection).
  function withLock<T>(fn: () => Promise<T>): Promise<T> {
    const locks = (typeof navigator === 'undefined' ? undefined : navigator.locks) as
      LockManager | undefined;
    return locks ? locks.request(`${config.keys.cloud}-sync`, fn) : fn();
  }

  async function run({
    interactive = false,
    mode = 'merge',
    retry = true,
  }: SyncOptions & { retry?: boolean } = {}): Promise<SyncResult<S>> {
    let s = local.cloudState();
    if (!s || s.linked === false) return { imported: null };
    // Google's hour is over: changes wait (amber dot) for a click instead of showing an error.
    if (!interactive && s.provider === 'google' && !(s.token && s.token.expires > Date.now())) {
      announce({ state: 'idle' });
      return { imported: null };
    }
    const provider = s.provider;
    const where = PROVIDERS[provider];
    const name = s.name ?? config.fileName;
    const cloud = api[provider];
    announce({ state: 'saving' });
    try {
      s = await cloud.access(s, interactive);
      // A link made before account ids were stored: the refresh token belongs to the account that
      // holds the save, so what it answers is the linked account (email may have changed). Once.
      if (provider === 'dropbox' && s.account && !s.account.id) {
        const known = await cloud.account(s).catch(() => null);
        if (known?.id) s = { ...s, account: known };
      }
      await adapter.flush?.();
      // Asked before the import: an import changes the data too, which is not "new here".
      const wasUnsaved = local.unsaved(s);
      const remote = await cloud.stat(s, name);
      let imported: S | null = null;
      let agreed: string | null = null;
      let ahead = false;
      let importedAt: string | null = null;
      if (remote && remote.rev !== s.rev) {
        const text = await cloud.download(s, remote);
        let result;
        try {
          result = await adapter.importText(text, mode);
        } catch (error) {
          if (error instanceof CloudError && error.code === 'unreadable') {
            throw new CloudError('unreadable', {
              params: { where, file: name, ...error.params },
            });
          }
          throw error;
        }
        imported = result.imported;
        ahead = result.localAhead ?? true;
        agreed = text;
        importedAt = new Date().toISOString();
        s = { ...s, rev: remote.rev, file: remote.id ?? s.file };
      }
      if (!remote || ahead || wasUnsaved) {
        await adapter.flush?.();
        const gatheredAt = new Date().toISOString(); // before reading: later edits stay "unsaved"
        const text = await adapter.exportText();
        if (text !== null) {
          if (config.maxBytes && text.length > config.maxBytes) {
            throw new CloudError('tooBig', {
              params: { size: `${Math.round(text.length / 1e6)} MB` },
            });
          }
          const saved = await cloud.upload(s, name, text, remote, adapter.fileProps?.());
          s = { ...s, rev: saved.rev, file: saved.id ?? s.file, savedAt: gatheredAt };
          agreed = text;
        }
      } else if (importedAt) {
        s = { ...s, savedAt: importedAt };
      }
      persist({ ...s, problem: null, syncedAt: new Date().toISOString() });
      if (agreed !== null) adapter.synced?.(agreed);
      announce({ state: 'saved', at: Date.now() });
      return { imported };
    } catch (error) {
      const err = error instanceof CloudError ? error : new CloudError('failed');
      if (err.code === 'conflict' && retry) return run({ interactive, retry: false });
      // Keep a refreshed token even when the save itself failed.
      const latest = local.cloudState();
      if (latest) {
        persist({
          ...latest,
          token: s?.token ?? latest.token,
          problem: err.auth ? 'auth' : 'error',
        });
      }
      announce({ state: err.auth ? 'auth' : 'error', error: err });
      throw err;
    }
  }

  /**
   * Saves a few seconds after each change (never later than maxWaitMs after the first one) and
   * when the page is hidden; checks for a save from another device when a page opens or comes
   * back, at most every recheckMs. Google past its hour leaves the changes waiting until a click.
   */
  const checkedKey = `${config.keys.cloud}-checked`;
  /** Remembers (for this tab's pages) that the cloud was just looked at. */
  function markChecked(): void {
    try {
      sessionStorage.setItem(checkedKey, String(Date.now()));
    } catch {
      // Without session storage every page checks.
    }
  }

  let started = false;
  function startAutoSave(): void {
    if (started) return;
    started = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let firstAt = 0;
    let lastCheck = 0;
    const due = (s: CloudState | null): s is CloudState =>
      !!s && s.linked !== false && s.problem !== 'auth';
    const flush = () => {
      clearTimeout(timer);
      firstAt = 0;
      const s = local.cloudState();
      if (due(s) && (local.unsaved(s) || s.problem === 'error')) sync().catch(() => {});
    };
    const kick = (delay: number) => {
      const now = Date.now();
      firstAt ||= now;
      clearTimeout(timer);
      timer = setTimeout(flush, Math.max(0, Math.min(delay, firstAt + maxWaitMs - now)));
    };
    const check = () => {
      const s = local.cloudState();
      if (!due(s)) return;
      lastCheck = Date.now();
      sync().catch(() => {});
    };
    addEventListener(config.events.changed, () => kick(debounceMs));
    addEventListener('online', () => kick(1000));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') kick(0);
      else if (Date.now() - lastCheck > recheckMs) check();
    });
    // A save from another device shows up when a page opens (at once when something here waits).
    const s = local.cloudState();
    if (!due(s)) return;
    let last = 0;
    try {
      last = Number(sessionStorage.getItem(checkedKey)) || 0;
    } catch {
      // Without session storage every page checks.
    }
    markChecked();
    if (local.unsaved(s) || s.problem === 'error' || Date.now() - last > recheckMs) check();
    else lastCheck = last;
  }

  return {
    AVAILABLE,
    loadGoogle,
    connectGoogle,
    connectDropbox,
    isDropboxReturn,
    finishDropbox,
    disconnect,
    revoke,
    list,
    link,
    sync,
    startAutoSave,
    syncStatus,
  };
}
