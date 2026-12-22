import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { confirmLicence, licenceFromUrl, request, shortlist } from './openverse.mjs';

/** Replace the network with a fixed series of answers; the last one repeats. */
function answers(t: TestContext, ...responses: (() => Response)[]) {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    const next = responses[Math.min(calls, responses.length - 1)]!;
    calls += 1;
    return next();
  });
  return () => calls;
}

const status =
  (code: number, headers: Record<string, string> = {}) =>
  () =>
    new Response('{}', { status: code, headers });

const noWait = async () => {};

test('a request that keeps failing throws rather than returning nothing', async (t) => {
  const calls = answers(t, status(500));
  await assert.rejects(request('https://example.test/a', { pause: noWait }), /HTTP 500/);
  assert.equal(calls(), 4);
});

test('a 429 is waited out for as long as the server asks', async (t) => {
  answers(t, status(429, { 'retry-after': '42' }), status(200));
  const waits: number[] = [];
  const response = await request('https://example.test/b', {
    pause: async (ms: number) => void waits.push(ms),
  });
  assert.equal(response.status, 200);
  assert.ok(waits.includes(42000));
});

test('a 429 asking for hours fails at once', async (t) => {
  const calls = answers(t, status(429, { 'retry-after': '36000' }));
  await assert.rejects(request('https://example.test/c', { pause: noWait }), /HTTP 429/);
  assert.equal(calls(), 1);
});

test('only the four accepted licences are recognised', () => {
  const cc = 'https://creativecommons.org';
  assert.equal(licenceFromUrl(`${cc}/licenses/by/2.0/`)?.licenseType, 'cc-by');
  assert.equal(licenceFromUrl(`${cc}/licenses/by-sa/4.0/`)?.licenseType, 'cc-by-sa');
  assert.equal(licenceFromUrl(`${cc}/publicdomain/zero/1.0/`)?.licenseType, 'cc0');
  assert.equal(licenceFromUrl(`${cc}/publicdomain/mark/1.0/`)?.licenseType, 'public-domain');
  for (const url of [
    `${cc}/licenses/by-nc/2.0/`,
    `${cc}/licenses/by-nd/2.0/`,
    'https://www.flickr.com/commons/usage/',
    undefined,
  ]) {
    assert.equal(licenceFromUrl(url), null, String(url));
  }
});

test('a photo whose page no longer offers an accepted licence is refused', async (t) => {
  answers(
    t,
    () =>
      new Response(
        JSON.stringify({
          license: 'CC BY-NC 2.0',
          license_url: 'https://creativecommons.org/licenses/by-nc/2.0/',
          author_name: 'Someone',
          url: 'https://live.staticflickr.com/1/2.jpg',
        }),
      ),
  );
  await assert.rejects(
    confirmLicence({ license: 'by', foreign_landing_url: 'https://www.flickr.com/photos/x/1' }),
    /not accepted/,
  );
});

test('a licence that cannot be read at the source is refused', async (t) => {
  const calls = answers(t, status(404));
  await assert.rejects(
    confirmLicence({ license: 'by', foreign_landing_url: 'https://example.test/photo' }),
    /cannot confirm/,
  );
  assert.equal(calls(), 0);
  await assert.rejects(
    confirmLicence({ license: 'by', foreign_landing_url: 'https://www.flickr.com/photos/x/2' }),
    /HTTP 404/,
  );
});

test('the shortlist drops repeats and small files and limits each uploader', () => {
  const photo = (id: string, creator: string, width = 1024) => ({ id, creator, width });
  const kept = shortlist(
    [photo('1', 'a'), photo('1', 'a'), photo('2', 'a'), photo('3', 'a'), photo('4', 'b', 500)],
    { perCreator: 2 },
  );
  assert.deepEqual(
    kept.map((r: { id: string }) => r.id),
    ['1', '2'],
  );
});
