// Cloud save, shared core. Identical in every repo (source of truth: Repo Organizer, cloud-core/src).
// Google Drive (the hidden app-data folder, scope drive.appdata) and Dropbox (the app's own
// folder), read and written straight from the browser with OAuth. There is no server in between.
// Google gives a browser one-hour tokens only; Dropbox stays connected with a refresh token.

import { CloudError } from './errors.ts';
import {
  PROVIDERS,
  type Account,
  type CloudConfig,
  type CloudState,
  type Provider,
  type RemoteFile,
} from './types.ts';

export interface Api {
  /** A usable token (renewed when allowed), or a CloudError with auth: true. */
  access(s: CloudState, interactive: boolean): Promise<CloudState>;
  account(s: CloudState): Promise<Account | null>;
  /** The file called `name`, or null when it is not there. */
  stat(s: CloudState, name: string): Promise<RemoteFile | null>;
  /** This app's files: names that start with `prefix`. */
  list(s: CloudState, prefix: string): Promise<RemoteFile[]>;
  download(s: CloudState, remote: RemoteFile): Promise<string>;
  /** Writes the file; with `remote` it only overwrites that version (else the file is new). */
  upload(
    s: CloudState,
    name: string,
    body: string,
    remote: RemoteFile | null,
    props?: Record<string, string>,
  ): Promise<RemoteFile>;
  revoke(s: CloudState): Promise<void>;
}

export interface DropboxReturn {
  token: NonNullable<CloudState['token']>;
  refresh: string | null;
  context: unknown;
  /** Whether to link and sync straight away (default) or only sign in. */
  link: boolean;
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
  error?: string;
}
interface GoogleOAuth {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    prompt: string;
    hint?: string;
    callback: (response: TokenResponse) => void;
    error_callback: (error: { type?: string }) => void;
  }): { requestAccessToken(): void };
  hasGrantedAllScopes(response: TokenResponse, scope: string): boolean;
  revoke(token: string, done: () => void): void;
}
declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GoogleOAuth } };
  }
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const random = (n: number) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const expiresAt = (seconds: unknown) =>
  Date.now() + Math.max(60, (Number(seconds) || 3600) - 120) * 1000;

const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const GOOGLE_VERSION = 'md5Checksum,headRevisionId,version';
const DBX_AUTHORIZE = 'https://www.dropbox.com/oauth2/authorize';
const DBX_TOKEN = 'https://api.dropboxapi.com/oauth2/token';
const DBX_API = 'https://api.dropboxapi.com/2';
const DBX_CONTENT = 'https://content.dropboxapi.com/2';
/** A Dropbox sign-in round trip older than this is treated as abandoned. */
const PENDING_TTL_MS = 30 * 60_000;

/** fetch, with a lost connection turned into a CloudError. */
async function send(provider: Provider, input: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(input, { ...init, referrerPolicy: 'no-referrer' });
  } catch {
    throw new CloudError('offline', { params: { where: PROVIDERS[provider] } });
  }
}
const failed = (provider: Provider, res: Response) =>
  new CloudError('http', { params: { where: PROVIDERS[provider], status: res.status } });

export function createProviders(config: CloudConfig) {
  /* Google Drive ---------------------------------------------------------------------------- */

  // Google's sign-in script, loaded on first need. Load it before the click that asks for a token,
  // or the browser may block the sign-in window.
  let gis: Promise<GoogleOAuth> | null = null;
  function loadGoogle(): Promise<GoogleOAuth> {
    gis ??= new Promise((resolve, reject) => {
      const ready = window.google?.accounts?.oauth2;
      if (ready) return resolve(ready);
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = () => {
        const oauth2 = window.google?.accounts?.oauth2;
        if (oauth2) resolve(oauth2);
        else {
          gis = null;
          reject(new CloudError('gisStart'));
        }
      };
      script.onerror = () => {
        gis = null;
        script.remove();
        reject(new CloudError('gisLoad'));
      };
      document.head.append(script);
    });
    return gis;
  }

  // A one-hour access token. `prompt` '' lets Google skip screens the visitor already agreed to;
  // 'select_account' asks which account to use. `hint` is the account expected.
  async function googleToken(prompt: string, hint?: string): Promise<CloudState['token']> {
    const oauth2 = await loadGoogle();
    return new Promise((resolve, reject) => {
      const client = oauth2.initTokenClient({
        client_id: config.googleClientId,
        scope: GOOGLE_SCOPE,
        prompt,
        ...(hint ? { hint } : {}),
        callback: (r) => {
          if (r.error) return reject(new CloudError('googleUnfinished', { auth: true }));
          if (!oauth2.hasGrantedAllScopes(r, GOOGLE_SCOPE)) {
            return reject(new CloudError('googleScope', { auth: true }));
          }
          resolve({ access: r.access_token, expires: expiresAt(r.expires_in) });
        },
        error_callback: (e) =>
          reject(
            new CloudError(e?.type === 'popup_closed' ? 'popupClosed' : 'popupBlocked', {
              auth: true,
            }),
          ),
      });
      client.requestAccessToken();
    });
  }

  async function gfetch(s: CloudState, input: string, init: RequestInit = {}): Promise<Response> {
    const res = await send('google', input, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string>),
        Authorization: `Bearer ${s.token?.access}`,
      },
    });
    if (res.status === 401) throw new CloudError('googleAgain', { auth: true });
    if (!res.ok) throw failed('google', res);
    return res;
  }

  interface DriveFile {
    id: string;
    name: string;
    md5Checksum?: string;
    headRevisionId?: string;
    version?: string;
    modifiedTime?: string;
    appProperties?: Record<string, string>;
  }
  // The content checksum is the version tag: Drive's own `version` counter keeps climbing for a
  // moment after an upload, which made every save look like a change from another device.
  const driveFile = (f: DriveFile): RemoteFile => ({
    id: f.id,
    name: f.name,
    rev: f.md5Checksum ?? f.headRevisionId ?? String(f.version ?? ''),
    ...(f.modifiedTime ? { modifiedAt: f.modifiedTime } : {}),
    ...(f.appProperties ? { props: f.appProperties } : {}),
  });
  const quote = (text: string) => text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  const google: Api = {
    async access(s, interactive) {
      if (s.token?.access && s.token.expires > Date.now()) return s;
      if (!interactive) throw new CloudError('googleClick', { auth: true });
      const expected = s.account?.email;
      const next = { ...s, token: await googleToken('', expected) };
      // A different account would silently start a second copy there: refuse it.
      if (expected) {
        const now = await google.account(next).catch(() => null);
        if (now?.email && now.email.toLowerCase() !== expected.toLowerCase()) {
          await google.revoke(next).catch(() => {});
          throw new CloudError('wrongAccount', { auth: true, params: { account: expected } });
        }
      }
      return next;
    },
    async account(s) {
      const r = (await (
        await gfetch(s, `${DRIVE}/about?fields=user(displayName,emailAddress)`)
      ).json()) as { user?: { displayName?: string; emailAddress?: string } };
      return { name: r.user?.displayName ?? '', email: r.user?.emailAddress ?? '' };
    },
    async stat(s, name) {
      const q = encodeURIComponent(`name='${quote(name)}' and trashed=false`);
      const fields = `files(id,name,${GOOGLE_VERSION},modifiedTime)`;
      const r = (await (
        await gfetch(s, `${DRIVE}/files?spaces=appDataFolder&q=${q}&fields=${fields}&pageSize=1`)
      ).json()) as { files?: DriveFile[] };
      const f = r.files?.[0];
      return f ? driveFile(f) : null;
    },
    async list(s, prefix) {
      const q = encodeURIComponent(`name contains '${quote(prefix)}' and trashed=false`);
      const fields = `files(id,name,${GOOGLE_VERSION},modifiedTime,appProperties)`;
      const r = (await (
        await gfetch(s, `${DRIVE}/files?spaces=appDataFolder&q=${q}&fields=${fields}&pageSize=100`)
      ).json()) as { files?: DriveFile[] };
      return (r.files ?? []).filter((f) => f.name.startsWith(prefix)).map(driveFile);
    },
    async download(s, remote) {
      return (await gfetch(s, `${DRIVE}/files/${remote.id}?alt=media`)).text();
    },
    async upload(s, name, body, remote, props) {
      const fields = `id,name,${GOOGLE_VERSION}`;
      let res: Response;
      if (remote) {
        res = await gfetch(
          s,
          `${DRIVE_UPLOAD}/files/${remote.id}?uploadType=media&fields=${fields}`,
          { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body },
        );
      } else {
        const boundary = `${name.replace(/\W+/g, '-')}-${random(12)}`;
        const meta = JSON.stringify({
          name,
          parents: ['appDataFolder'],
          mimeType: 'application/json',
          ...(props ? { appProperties: props } : {}),
        });
        res = await gfetch(s, `${DRIVE_UPLOAD}/files?uploadType=multipart&fields=${fields}`, {
          method: 'POST',
          headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
          body: `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`,
        });
      }
      return driveFile((await res.json()) as DriveFile);
    },
    async revoke(s) {
      const token = s.token;
      if (!token?.access || token.expires <= Date.now()) return;
      const oauth2 = await loadGoogle();
      await new Promise<void>((done) => oauth2.revoke(token.access, done));
    },
  };

  /* Dropbox --------------------------------------------------------------------------------- */
  // OAuth with PKCE (no app secret in a static site): the visitor goes to Dropbox and comes back
  // to the redirect address with a code, which finishDropbox() trades for a refresh token.

  interface DropboxToken {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  }
  interface DropboxMeta {
    '.tag'?: string;
    id: string;
    name: string;
    rev: string;
    server_modified?: string;
  }

  async function dropboxToken(
    params: Record<string, string>,
  ): Promise<Required<Pick<DropboxToken, 'access_token'>> & DropboxToken> {
    const res = await send('dropbox', DBX_TOKEN, {
      method: 'POST',
      body: new URLSearchParams({ client_id: config.dropboxAppKey, ...params }),
    });
    const r = (await res.json().catch(() => ({}))) as DropboxToken;
    if (!res.ok || !r.access_token) throw new CloudError('dropboxAgain', { auth: true });
    return { ...r, access_token: r.access_token };
  }

  async function dfetch(
    s: CloudState,
    input: string,
    { arg, body, json }: { arg?: unknown; body?: string; json?: unknown } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = { Authorization: `Bearer ${s.token?.access}` };
    // Dropbox-API-Arg must be ASCII: escape everything else as \uXXXX.
    if (arg) {
      headers['Dropbox-API-Arg'] = JSON.stringify(arg).replace(
        /[\u007f-￿]/g,
        (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
      );
    }
    if (json !== undefined) headers['Content-Type'] = 'application/json';
    else if (body !== undefined) headers['Content-Type'] = 'application/octet-stream';
    const res = await send('dropbox', input, {
      method: 'POST',
      headers,
      body: json !== undefined ? JSON.stringify(json) : (body ?? null),
    });
    if (res.status === 401) throw new CloudError('dropboxAgain', { auth: true });
    return res;
  }

  const dropboxFile = (m: DropboxMeta): RemoteFile => ({
    id: m.id,
    name: m.name,
    rev: m.rev,
    ...(m.server_modified ? { modifiedAt: m.server_modified } : {}),
  });
  const path = (name: string) => `/${name}`;

  const dropbox: Api = {
    async access(s) {
      if (s.token?.access && s.token.expires > Date.now()) return s;
      if (!s.refresh) throw new CloudError('dropboxAgain', { auth: true });
      const r = await dropboxToken({ grant_type: 'refresh_token', refresh_token: s.refresh });
      return { ...s, token: { access: r.access_token, expires: expiresAt(r.expires_in) } };
    },
    async account(s) {
      const res = await dfetch(s, `${DBX_API}/users/get_current_account`);
      if (!res.ok) return null;
      const r = (await res.json()) as {
        account_id?: string;
        name?: { display_name?: string };
        email?: string;
      };
      return {
        name: r.name?.display_name ?? '',
        email: r.email ?? '',
        ...(r.account_id ? { id: r.account_id } : {}),
      };
    },
    async stat(s, name) {
      const res = await dfetch(s, `${DBX_API}/files/get_metadata`, { json: { path: path(name) } });
      if (res.status === 409) return null; // not there yet
      if (!res.ok) throw failed('dropbox', res);
      return dropboxFile((await res.json()) as DropboxMeta);
    },
    async list(s, prefix) {
      const files: RemoteFile[] = [];
      let res = await dfetch(s, `${DBX_API}/files/list_folder`, { json: { path: '' } });
      for (;;) {
        if (!res.ok) throw failed('dropbox', res);
        const page = (await res.json()) as {
          entries: DropboxMeta[];
          has_more: boolean;
          cursor: string;
        };
        for (const m of page.entries) {
          if (m['.tag'] === 'file' && m.name.startsWith(prefix)) files.push(dropboxFile(m));
        }
        if (!page.has_more) return files;
        res = await dfetch(s, `${DBX_API}/files/list_folder/continue`, {
          json: { cursor: page.cursor },
        });
      }
    },
    async download(s, remote) {
      const res = await dfetch(s, `${DBX_CONTENT}/files/download`, {
        arg: { path: path(remote.name) },
      });
      if (!res.ok) throw failed('dropbox', res);
      return res.text();
    },
    async upload(s, name, body, remote) {
      // "update" only writes over the version this browser saw; anything newer answers 409 and
      // the sync starts over with that version merged in.
      const mode = remote ? { '.tag': 'update', update: remote.rev } : { '.tag': 'add' };
      const res = await dfetch(s, `${DBX_CONTENT}/files/upload`, {
        arg: { path: path(name), mode, autorename: false, mute: true },
        body,
      });
      if (res.status === 409) throw new CloudError('conflict');
      if (!res.ok) throw failed('dropbox', res);
      return dropboxFile((await res.json()) as DropboxMeta);
    },
    async revoke(s) {
      if (s.token?.access && s.token.expires > Date.now()) {
        await dfetch(s, `${DBX_API}/auth/token/revoke`);
      }
    },
  };

  const api: Record<Provider, Api> = { google, dropbox };

  /** Starts the Dropbox round trip (this page is left for Dropbox's). */
  async function beginDropbox({
    context,
    link = true,
  }: { context?: unknown; link?: boolean } = {}): Promise<void> {
    const verifier = random(48);
    const challenge = b64url(
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
    );
    const state = random(16);
    try {
      localStorage.setItem(
        config.keys.pkce,
        JSON.stringify({ verifier, state, context, link, at: Date.now() }),
      );
    } catch {
      throw new CloudError('storage');
    }
    const q = new URLSearchParams({
      client_id: config.dropboxAppKey,
      response_type: 'code',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      redirect_uri: config.redirectUri(),
      token_access_type: 'offline',
      state,
    });
    location.assign(`${DBX_AUTHORIZE}?${q}`);
  }

  /** True when this page's address is Dropbox's answer to beginDropbox(). */
  function isDropboxReturn(): boolean {
    const params = new URLSearchParams(location.search);
    return params.has('state') && (params.has('code') || params.has('error'));
  }

  /** The PKCE secret kept for this round trip (read once), or null. */
  function takePending(): {
    verifier: string;
    state: string;
    context?: unknown;
    link?: boolean;
    at?: number;
  } | null {
    try {
      const value = JSON.parse(localStorage.getItem(config.keys.pkce) ?? 'null');
      localStorage.removeItem(config.keys.pkce);
      return value;
    } catch {
      return null;
    }
  }

  /** On the redirect page: reads Dropbox's answer from the address and trades it for tokens. */
  async function completeDropbox(): Promise<DropboxReturn> {
    const params = new URLSearchParams(location.search);
    const pending = takePending();
    // The code must not stay in the address (history, bookmarks, a reload).
    history.replaceState(history.state, '', location.pathname + location.hash);
    if (params.has('error')) {
      throw new CloudError(
        params.get('error') === 'access_denied' ? 'denied' : 'dropboxUnfinished',
      );
    }
    if (!pending || pending.state !== params.get('state')) throw new CloudError('foreign');
    if (Date.now() - (pending.at ?? 0) > PENDING_TTL_MS) throw new CloudError('expired');
    const r = await dropboxToken({
      grant_type: 'authorization_code',
      code: params.get('code') ?? '',
      code_verifier: pending.verifier,
      redirect_uri: config.redirectUri(),
    });
    return {
      token: { access: r.access_token, expires: expiresAt(r.expires_in) },
      refresh: r.refresh_token ?? null,
      context: pending.context,
      link: pending.link !== false,
    };
  }

  return { api, loadGoogle, googleToken, beginDropbox, isDropboxReturn, completeDropbox };
}
