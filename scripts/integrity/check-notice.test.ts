import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkNotice } from './check-notice.mjs';

const SCRIPT = fileURLToPath(new URL('./check-notice.mjs', import.meta.url));

const photo = (license: string, host: string, version?: string) => ({
  file: 'carData/a.json',
  logo: false,
  format: 'webp',
  host,
  license,
  version,
});

const content = () => ({
  images: [
    photo('cc-by-sa', 'commons.wikimedia.org', '4.0'),
    photo('cc-by', 'www.flickr.com', '2.0'),
    photo('cc0', 'www.flickr.com', '1.0'),
    {
      file: 'brandData/b.json',
      logo: true,
      format: 'svg',
      host: 'commons.wikimedia.org',
      license: 'trademark-nominative-use',
      version: undefined,
    },
  ],
  references: [
    { key: 'w', url: 'https://en.wikipedia.org/wiki/A', license: 'CC BY-SA 4.0' },
    { key: 'r', url: 'https://opendata.rdw.nl/a', license: 'CC0' },
  ],
});

/** A notice whose every figure agrees with `content()`. */
const NOTICE = `# Third-party material

## Data and services

| Name | Used for | Terms |
| --- | --- | --- |
| [Wikipedia](https://en.wikipedia.org) | cited (1 entries in \`src/data/references.json\`), CC BY-SA 4.0 | x |
| [US EPA, fueleconomy.gov](https://www.fueleconomy.gov) | vehicle data (0 references) | x |
| [NHTSA, vPIC](https://vpic.nhtsa.dot.gov) | vehicle data (0 references) | x |
| [NRCan, open.canada.ca](https://open.canada.ca) | vehicle data (0 references) | x |
| [RDW, opendata.rdw.nl](https://opendata.rdw.nl) | vehicle data (1 reference) | 0 recorded as public domain and 1 as CC0 |

## Media

4 images carry a credit: 3 photographs and 1 manufacturer logos. 2 come from Wikimedia Commons and 2 from Flickr (found through Openverse).

**Photographs (3)**

| License | Count |
| --- | --- |
| CC BY-SA (4.0: 1) | 1 |
| CC BY (2.0: 1) | 1 |
| CC0 | 1 |
| Public domain | 0 |

**Manufacturer logos (1)** (1 SVG and 0 WebP)

## License texts

Copyright 2017.
`;

test('a notice that matches the content passes', () => {
  const result = checkNotice(NOTICE, content());
  assert.deepEqual(result.stale, []);
  assert.deepEqual(result.broken, []);
});

test('a wrong figure is reported, and writing changes that figure only', () => {
  const wrong = NOTICE.replace('2 from Flickr', '9 from Flickr')
    .replace('(2.0: 1) | 1', '(4.0: 7) | 7')
    .replace('(1 reference)', '(3 references)');
  const result = checkNotice(wrong, content());
  assert.equal(result.stale.length, 4);
  assert.deepEqual(result.broken, []);
  assert.equal(result.text, NOTICE);
});

test('a source or licence the notice does not name fails', () => {
  const data = content();
  data.images.push(photo('cc-by', 'example.test', '2.0'), photo('gfdl', 'www.flickr.com'));
  data.images.push(photo('fair-use-editorial', 'www.flickr.com'));
  data.references.push({ key: 'z', url: 'https://example.test/z', license: 'CC0' });
  const broken = checkNotice(NOTICE, data).broken.join('\n');
  assert.match(broken, /image source "example\.test"/);
  assert.match(broken, /row for GFDL/);
  assert.match(broken, /licence "fair-use-editorial"/);
  assert.match(broken, /reference "z": source "example\.test"/);
});

test('a reworded sentence fails instead of going unchecked', () => {
  const result = checkNotice(NOTICE.replace('images carry a credit', 'pictures'), content());
  assert.match(result.broken.join('\n'), /cannot find .* image totals/);
});

test('a new figure that nothing counts fails', () => {
  const added = NOTICE.replace('## License texts', 'There are 12 more.\n\n## License texts');
  assert.match(checkNotice(added, content()).broken.join('\n'), /nothing counts: "There are 12/);
});

/** A minimal project on disk: one Commons photograph and the notice given. */
function project(t: TestContext, notice: string) {
  const root = mkdtempSync(path.join(tmpdir(), 'notice-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'src', 'content', 'carData'), { recursive: true });
  mkdirSync(path.join(root, 'src', 'data'));
  const credit = {
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:A.jpg',
    licenseType: 'public-domain',
  };
  writeFileSync(
    path.join(root, 'src', 'content', 'carData', 'a.json'),
    JSON.stringify({ hero: { src: '/a.webp', credit } }),
  );
  writeFileSync(path.join(root, 'src', 'data', 'references.json'), '{"entries":[]}');
  writeFileSync(path.join(root, 'THIRD_PARTY.md'), notice);
  return root;
}

test('the command exits 1 on a wrong figure and 0 once it has written the right one', (t) => {
  const root = project(t, NOTICE);
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [SCRIPT, '--root', root, ...args], { encoding: 'utf8' });

  const before = run();
  assert.equal(before.status, 1);
  assert.match(before.stderr, /image totals: says "4", the content has "1"/);
  assert.equal(readFileSync(path.join(root, 'THIRD_PARTY.md'), 'utf8'), NOTICE);

  assert.equal(run('--write').status, 0);
  assert.equal(run().status, 0);
});
