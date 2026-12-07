// Cloud save, shared e2e stub. Identical in every repo (source of truth: Repo Organizer,
// cloud-core/e2e). Fakes Dropbox, Google sign-in and Google Drive at the network, so no test ever
// reaches a real cloud. Works with any Playwright runner (it only needs page.route).
//
//   const cloud = await stubCloud(page);
//   await page.addInitScript(...dropboxReturnScript({ pkceKey: 'xp-dropbox-pkce' }));
//   await page.goto('user/?code=code-1&state=state-1');
//   expect(cloud.files.get('app-save.json')).toBeDefined();

interface RouteLike {
  request(): {
    url(): string;
    method(): string;
    postData(): string | null;
    headers(): Record<string, string>;
  };
  abort(errorCode?: string): Promise<unknown>;
  fulfill(response: {
    status?: number;
    contentType?: string;
    body?: string;
    headers?: Record<string, string>;
  }): Promise<unknown>;
}
interface PageLike {
  route(url: string | RegExp, handler: (route: RouteLike) => unknown): Promise<unknown>;
}

export interface FakeFile {
  text: string;
  rev: string;
}

export interface CloudHandle {
  /** The fake app folder: file name to content and version. */
  files: Map<string, FakeFile>;
  /** Every request, as "METHOD host/path". */
  calls: string[];
  /** Bodies sent to the token endpoint (to check the PKCE verifier and redirect address). */
  tokenBodies: string[];
  /** How many times the app asked Dropbox to end its access. */
  revokeCalls: number;
  /** Texts uploaded, in order. */
  uploads: string[];
  /** The signed-in account. */
  account: { name: string; email: string };
  /** Every API call fails as if the device had no connection. */
  offline: boolean;
  /** Every API call answers 401, as if the access was revoked. */
  revoked: boolean;
  /** Puts a file there as if another device had saved it; returns its new version. */
  put(name: string, text: string): string;
}

const FAKE_GIS = `
window.google = { accounts: { oauth2: {
  initTokenClient: (cfg) => ({ requestAccessToken: () => cfg.callback({ access_token: 'g-access', expires_in: 3600 }) }),
  hasGrantedAllScopes: () => true,
  revoke: (_token, done) => done(),
} } };`;

/**
 * Routes one page's cloud requests to a fake cloud. `share` points a second page (another
 * browser) at the same fake cloud, so one browser can save and the other can sign in.
 */
export async function stubCloud(
  page: PageLike,
  {
    account = { name: 'Sam Kade', email: 'sam@example.com' },
    share,
  }: { account?: { name: string; email: string }; share?: CloudHandle } = {},
): Promise<CloudHandle> {
  let seq = 1;
  const cloud: CloudHandle = share ?? {
    files: new Map(),
    calls: [],
    tokenBodies: [],
    uploads: [],
    revokeCalls: 0,
    account,
    offline: false,
    revoked: false,
    put(name, text) {
      const rev = `r${seq++}`;
      cloud.files.set(name, { text, rev });
      return rev;
    },
  };
  const json = (route: RouteLike, status: number, body: unknown) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: body === null ? 'null' : JSON.stringify(body),
    });
  const meta = (name: string, f: FakeFile) => ({
    '.tag': 'file',
    id: `id:${name}`,
    name,
    rev: f.rev,
    server_modified: '2026-01-01T00:00:00Z',
  });
  const note = (route: RouteLike) => {
    const r = route.request();
    cloud.calls.push(`${r.method()} ${new URL(r.url()).host}${new URL(r.url()).pathname}`);
  };

  // Dropbox's own sign-in page is never reached: tests follow the redirect by hand.
  await page.route('https://www.dropbox.com/oauth2/authorize*', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Dropbox</title>' }),
  );

  await page.route('https://api.dropboxapi.com/**', async (route) => {
    note(route);
    const path = new URL(route.request().url()).pathname;
    if (cloud.offline) return route.abort('internetdisconnected');
    if (path === '/oauth2/token') {
      const body = route.request().postData() ?? '';
      cloud.tokenBodies.push(body);
      // A revoked grant cannot be renewed.
      if (cloud.revoked && body.includes('grant_type=refresh_token'))
        return json(route, 400, { error: 'invalid_grant' });
      return json(route, 200, {
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        expires_in: 14400,
      });
    }
    if (cloud.revoked) return json(route, 401, { error: 'expired_access_token' });
    if (path === '/2/users/get_current_account') {
      return json(route, 200, {
        name: { display_name: cloud.account.name },
        email: cloud.account.email,
      });
    }
    if (path === '/2/files/get_metadata') {
      const name = JSON.parse(route.request().postData() ?? '{}').path?.slice(1) as string;
      const f = cloud.files.get(name);
      return f
        ? json(route, 200, meta(name, f))
        : json(route, 409, { error_summary: 'path/not_found/' });
    }
    if (path === '/2/files/list_folder') {
      return json(route, 200, {
        entries: [...cloud.files].map(([n, f]) => meta(n, f)),
        has_more: false,
        cursor: '',
      });
    }
    if (path === '/2/auth/token/revoke') {
      cloud.revokeCalls++;
      return json(route, 200, null);
    }
    return json(route, 404, {});
  });

  await page.route('https://content.dropboxapi.com/**', async (route) => {
    note(route);
    if (cloud.offline) return route.abort('internetdisconnected');
    if (cloud.revoked) return json(route, 401, {});
    const path = new URL(route.request().url()).pathname;
    const arg = JSON.parse(route.request().headers()['dropbox-api-arg'] ?? '{}') as {
      path: string;
      mode?: { '.tag': string; update?: string };
    };
    const name = arg.path.slice(1);
    const f = cloud.files.get(name);
    if (path === '/2/files/download') return route.fulfill({ status: 200, body: f?.text ?? '' });
    if (path === '/2/files/upload') {
      // "add" needs a new file, "update" the version the visitor saw: anything else is a conflict.
      if (arg.mode?.['.tag'] === 'add' && f) return json(route, 409, {});
      if (arg.mode?.['.tag'] === 'update' && f?.rev !== arg.mode.update)
        return json(route, 409, {});
      const text = route.request().postData() ?? '';
      cloud.uploads.push(text);
      const rev = cloud.put(name, text);
      return json(route, 200, meta(name, { text, rev }));
    }
    return json(route, 404, {});
  });

  // Google: its sign-in script is replaced, Drive is faked.
  await page.route('https://accounts.google.com/gsi/client', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: FAKE_GIS }),
  );
  const drive = (name: string, f: FakeFile) => ({
    id: `g:${name}`,
    name,
    md5Checksum: `m${f.rev}`,
    version: '99',
    modifiedTime: '2026-01-01T00:00:00Z',
  });
  await page.route('https://www.googleapis.com/**', async (route) => {
    note(route);
    if (cloud.offline) return route.abort('internetdisconnected');
    if (cloud.revoked) return json(route, 401, {});
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname === '/drive/v3/about') {
      return json(route, 200, {
        user: { displayName: cloud.account.name, emailAddress: cloud.account.email },
      });
    }
    if (url.pathname === '/drive/v3/files') {
      const q = url.searchParams.get('q') ?? '';
      const hits = [...cloud.files].filter(
        ([n]) => q.includes(`name='${n}'`) || q.includes('contains'),
      );
      return json(route, 200, { files: hits.map(([n, f]) => drive(n, f)) });
    }
    if (url.pathname.startsWith('/drive/v3/files/g:')) {
      return route.fulfill({
        status: 200,
        body: cloud.files.get(url.pathname.slice('/drive/v3/files/g:'.length))?.text ?? '',
      });
    }
    if (url.pathname.startsWith('/upload/drive/v3/files')) {
      const body = route.request().postData() ?? '';
      const patch = method === 'PATCH';
      const name = patch
        ? (url.pathname.split('g:')[1] ?? 'unknown')
        : (/"name":"([^"]+)"/.exec(body)?.[1] ?? 'unknown');
      const text = patch
        ? body
        : (body.split('Content-Type: application/json\r\n\r\n')[1]?.split('\r\n--')[0] ?? '');
      cloud.uploads.push(text);
      return json(route, 200, drive(name, { text, rev: cloud.put(name, text) }));
    }
    return json(route, 404, {});
  });

  return cloud;
}

/**
 * Arguments for page.addInitScript(fn, arg): leaves the browser as if it had just started a
 * Dropbox sign-in (so the answer in the address, ?code=code-1&state=state-1, is its own).
 */
export function dropboxReturnScript(options: {
  pkceKey: string;
  context?: unknown;
  link?: boolean;
}): [
  (o: { pkceKey: string; context?: unknown; link?: boolean }) => void,
  { pkceKey: string; context?: unknown; link?: boolean },
] {
  return [
    (o) => {
      localStorage.setItem(
        o.pkceKey,
        JSON.stringify({
          verifier: 'verifier-1',
          state: 'state-1',
          context: o.context,
          link: o.link !== false,
          at: Date.now(),
        }),
      );
    },
    options,
  ];
}
