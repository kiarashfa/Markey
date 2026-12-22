/**
 * Openverse, the second photo source. Wikimedia Commons is asked first; this is
 * for the cars it covers badly or not at all.
 *
 * Three choices here come from what the API actually returned for cars:
 *
 *  - **Flickr only.** With Wikimedia set aside (Commons is already searched
 *    directly), every car result was from Flickr, and Flickr is a source whose
 *    licence can be confirmed by machine.
 *  - **The `photograph` category first, then everything.** The category gives
 *    cleaner shots of cars but is set on a minority of records; some cars have
 *    none in it at all.
 *  - **A limit per uploader.** One person's set from one motor show or race can
 *    fill most of a results page.
 *
 * **An Openverse licence tag is a claim, not a fact.** It was copied when the
 * photo was indexed, which can be years ago, so nothing is downloaded until the
 * photo's own page confirms it (`confirmLicence`). That still cannot catch an
 * uploader licensing a picture that was never theirs, such as a scanned
 * brochure: only looking at the image catches that.
 *
 * A request that fails throws. An empty list means the search ran and matched
 * nothing, never that it could not run.
 *
 * Requests are made here, with this module's own User-Agent. The client used for
 * Wikimedia identifies the project to Wikimedia in particular and is not for
 * other services.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const OPENVERSE_USER_AGENT = 'Markey (https://github.com/kiarashfa/Markey)';

const API = 'https://api.openverse.org/v1';
const OEMBED = 'https://www.flickr.com/services/oembed/';
const ENV_FILE = fileURLToPath(new URL('../../../.env', import.meta.url));
const LICENSES = 'by,by-sa,cc0,pdm';
/** The largest page an authenticated caller may ask for. */
const PAGE_SIZE = 50;
const MIN_WIDTH = 800;

const RETRIES = 3;
const TIMEOUT_MS = 60000;
// The rate limit is per minute, so the waits have to add up to more than one.
const BACKOFF_MS = 20000;
// A spent daily quota asks for hours: failing at once is more use than sleeping.
const MAX_WAIT_MS = 120000;

/** Minimum gap between requests to one host. The API key is shared with other projects. */
const HOST_DELAY_MS = 1000;
const lastCallAt = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetch, waiting out a 429 or a server error. Returns only a successful
 * response; anything else throws. `pause` exists so tests need not wait.
 */
export async function request(url, { method = 'GET', headers = {}, body, pause = sleep } = {}) {
  const { host } = new URL(url);
  for (let attempt = 0; ; attempt += 1) {
    const turn = (lastCallAt.get(host) ?? 0) + HOST_DELAY_MS - Date.now();
    if (turn > 0) await pause(turn);
    lastCallAt.set(host, Date.now());

    let response;
    try {
      response = await fetch(url, {
        method,
        body,
        headers: { 'User-Agent': OPENVERSE_USER_AGENT, ...headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      if (attempt >= RETRIES) throw new Error(`${method} ${url} failed: ${error.message}`);
      await pause(2000 * (attempt + 1));
      continue;
    }
    if (response.ok) return response;

    if ((response.status === 429 || response.status >= 500) && attempt < RETRIES) {
      const retryAfter = Number(response.headers.get('retry-after'));
      const wait = retryAfter > 0 ? retryAfter * 1000 : BACKOFF_MS * (attempt + 1);
      if (wait <= MAX_WAIT_MS) {
        await pause(wait);
        continue;
      }
    }
    throw new Error(`${method} ${url} → HTTP ${response.status}`);
  }
}

/** The two keys, from the environment or `.env`. Never printed or returned to a caller outside. */
function credentials() {
  let file = {};
  try {
    file = parseEnv(readFileSync(ENV_FILE, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const id = process.env.OPENVERSE_CLIENT_ID ?? file.OPENVERSE_CLIENT_ID;
  const secret = process.env.OPENVERSE_CLIENT_SECRET ?? file.OPENVERSE_CLIENT_SECRET;
  if (!id || !secret) {
    throw new Error('Openverse needs OPENVERSE_CLIENT_ID and OPENVERSE_CLIENT_SECRET in .env');
  }
  return { id, secret };
}

let token = null;

async function accessToken() {
  if (token) return token;
  const { id, secret } = credentials();
  const response = await request(`${API}/auth_tokens/token/`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: id,
      client_secret: secret,
    }),
  });
  const data = await response.json();
  if (!data.access_token) throw new Error('Openverse returned no access token');
  token = data.access_token;
  return token;
}

async function api(pathname, params = {}) {
  const url = new URL(`${API}${pathname}`);
  url.search = new URLSearchParams(params).toString();
  const response = await request(url.href, {
    headers: { Authorization: `Bearer ${await accessToken()}` },
  });
  return response.json();
}

async function searchPage(words, extra) {
  const data = await api('/images/', {
    q: words,
    license: LICENSES,
    source: 'flickr',
    aspect_ratio: 'wide',
    page_size: PAGE_SIZE,
    ...extra,
  });
  if (!Array.isArray(data.results)) {
    throw new Error('Openverse search answered without a result list');
  }
  return data.results;
}

/**
 * Drops repeats and pictures too small to use, then keeps at most `perCreator`
 * from any one uploader, preserving the order given.
 */
export function shortlist(records, { perCreator = 3, limit = 18 } = {}) {
  const seen = new Set();
  const byCreator = new Map();
  const kept = [];
  for (const record of records) {
    if (seen.has(record.id)) continue;
    seen.add(record.id);
    if (record.width && record.width < MIN_WIDTH) continue;
    const creator = record.creator ?? record.id;
    const count = byCreator.get(creator) ?? 0;
    if (count >= perCreator) continue;
    byCreator.set(creator, count + 1);
    kept.push(record);
    if (kept.length === limit) break;
  }
  return kept;
}

export async function search(words, options) {
  const photographs = await searchPage(words, { category: 'photograph' });
  const everything = await searchPage(words, {});
  return shortlist([...photographs, ...everything], options);
}

export const imageById = (id) => api(`/images/${encodeURIComponent(id)}/`);

/** A licence URL mapped onto the schema, for the four licences this source may supply. */
export function licenceFromUrl(url) {
  const match =
    /^https?:\/\/creativecommons\.org\/(licenses\/(by|by-sa)|publicdomain\/(zero|mark))\/(\d\.\d)\/?$/.exec(
      url ?? '',
    );
  if (!match) return null;
  const [, , by, dedication, version] = match;
  const licenseType = by ? `cc-${by}` : dedication === 'zero' ? 'cc0' : 'public-domain';
  return { licenseType, licenseVersion: version, licenseUrl: url };
}

/**
 * Reads the licence, title and author from the photo's own page (Flickr's
 * oEmbed endpoint for `foreign_landing_url`). Those are what get credited.
 * Throws when the page cannot be read or does not state an accepted licence.
 */
export async function confirmLicence(record) {
  const landing = record.foreign_landing_url;
  if (!/^https:\/\/(www\.)?flickr\.com\/photos\//.test(landing ?? '')) {
    throw new Error(`cannot confirm a licence automatically on ${landing}: use another photograph`);
  }
  const response = await request(
    `${OEMBED}?${new URLSearchParams({ format: 'json', url: landing })}`,
  );
  const page = await response.json();

  const licence = licenceFromUrl(page.license_url);
  if (!licence) {
    throw new Error(
      `${landing} now says "${page.license ?? 'no licence'}", which is not accepted (Openverse has "${record.license}"): use another photograph`,
    );
  }
  const author = page.author_name?.trim();
  if (!author) throw new Error(`${landing} names no author: use another photograph`);
  if (!/^https:\/\/live\.staticflickr\.com\//.test(page.url ?? '')) {
    throw new Error(`${landing} offers no image file`);
  }

  return {
    ...licence,
    licenseName: page.license,
    author,
    title: page.title?.trim() || undefined,
    sourceUrl: landing,
    fileUrl: page.url,
  };
}
