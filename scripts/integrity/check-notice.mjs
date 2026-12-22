#!/usr/bin/env node
/**
 * Does THIRD_PARTY.md still say what the content holds?
 *
 *   node scripts/integrity/check-notice.mjs            # fail on any difference
 *   node scripts/integrity/check-notice.mjs --write    # rewrite the figures, nothing else
 *
 * The notice states how many images there are by source and licence, and how
 * many references come from each publisher. Every content change can make those
 * false with nothing else noticing, so they are recounted here.
 *
 * `--write` only ever replaces figures. A source or licence the notice does not
 * name, a sentence that can no longer be found, and a figure nothing here
 * counts all need a person, and still fail after writing.
 *
 *   --root <dir>   project to check, default this repository
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const NOTICE = 'THIRD_PARTY.md';
const COLLECTIONS = ['carData', 'brandData', 'conceptData'];

/** Image hosts, by the name the notice calls them. */
const IMAGE_SOURCES = {
  'commons.wikimedia.org': 'commons',
  'www.flickr.com': 'flickr',
};

/** Reference hosts. Anything else is a publisher the notice does not credit. */
const REFERENCE_SOURCES = [
  [/(^|\.)wikipedia\.org$/, 'wikipedia'],
  [/(^|\.)fueleconomy\.gov$/, 'epa'],
  [/^vpic\.nhtsa\.dot\.gov$/, 'nhtsa'],
  [/^open\.canada\.ca$/, 'nrcan'],
  [/^opendata\.rdw\.nl$/, 'rdw'],
  [/^commons\.wikimedia\.org$/, 'commons'],
];

/** Photograph licences, by the label of their row in the notice's table. */
const LICENSE_ROWS = {
  'cc-by-sa': 'CC BY-SA',
  'cc-by': 'CC BY',
  cc0: 'CC0',
  'public-domain': 'Public domain',
  'cc-by-nc': 'CC BY-NC',
  'cc-by-nd': 'CC BY-ND',
  gfdl: 'GFDL',
};
/** Rows the notice always has; the others are needed only once in use. */
const STANDING_ROWS = ['cc-by-sa', 'cc-by', 'cc0', 'public-domain'];
/** These have one version or none, so their rows list no breakdown. */
const UNVERSIONED = new Set(['cc0', 'public-domain']);

const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

/** Every image and reference in the project, reduced to what the notice counts. */
export function readContent(root) {
  const images = [];
  const walk = (node, collection, file) => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child, collection, file);
    } else if (node && typeof node === 'object') {
      if (node.src && node.credit) {
        images.push({
          file,
          logo: collection === 'brandData',
          format: path.extname(node.src).slice(1).toLowerCase(),
          host: hostOf(node.credit.sourceUrl),
          license: node.credit.licenseType,
          version: node.credit.licenseVersion,
        });
      } else {
        for (const child of Object.values(node)) walk(child, collection, file);
      }
    }
  };
  for (const collection of COLLECTIONS) {
    const dir = path.join(root, 'src', 'content', collection);
    let files;
    try {
      files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    for (const file of files) {
      walk(
        JSON.parse(readFileSync(path.join(dir, file), 'utf8')),
        collection,
        `${collection}/${file}`,
      );
    }
  }
  const bibliography = path.join(root, 'src', 'data', 'references.json');
  return { images, references: JSON.parse(readFileSync(bibliography, 'utf8')).entries };
}

const references = (n) => `${n} reference${n === 1 ? '' : 's'}`;

/** `4.0: 170, 3.0: 63`: most used first, then the newer version. */
function breakdown(photos) {
  const counts = new Map();
  for (const { version = 'unversioned' } of photos) {
    counts.set(version, (counts.get(version) ?? 0) + 1);
  }
  const list = [...counts]
    .sort(([a, m], [b, n]) => n - m || b.localeCompare(a, 'en'))
    .map(([version, n]) => `${version}: ${n}`)
    .join(', ');
  return list ? ` (${list})` : '';
}

/**
 * Compare `text` with `content`.
 *
 * Returns the text with its figures corrected, the figures that differed
 * (`stale`, which writing fixes) and everything only a person can fix
 * (`broken`).
 */
export function checkNotice(text, content) {
  const stale = [];
  const broken = [];
  const photos = content.images.filter((i) => !i.logo);
  const logos = content.images.filter((i) => i.logo);

  const bySource = { commons: 0, flickr: 0 };
  for (const image of content.images) {
    const source = IMAGE_SOURCES[image.host];
    if (!source) {
      broken.push(`${image.file}: image source "${image.host}" is not named in the notice`);
    } else {
      bySource[source] += 1;
    }
  }
  for (const logo of logos) {
    if (logo.license !== 'trademark-nominative-use' || IMAGE_SOURCES[logo.host] !== 'commons') {
      broken.push(
        `${logo.file}: the notice says logos are used under nominative use and come from Commons`,
      );
    }
    if (!['svg', 'webp'].includes(logo.format)) {
      broken.push(`${logo.file}: the notice counts SVG and WebP logos, not "${logo.format}"`);
    }
  }
  for (const photo of photos) {
    if (!LICENSE_ROWS[photo.license]) {
      broken.push(
        `${photo.file}: photograph licence "${photo.license}" is not named in the notice`,
      );
    }
  }

  const cited = {};
  for (const reference of content.references) {
    const host = hostOf(reference.url);
    const source = REFERENCE_SOURCES.find(([pattern]) => pattern.test(host))?.[1];
    if (!source) {
      broken.push(`reference "${reference.key}": source "${host}" is not named in the notice`);
      continue;
    }
    (cited[source] ??= []).push(reference);
  }
  const total = (source) => cited[source]?.length ?? 0;
  const rdwAs = (prefix) => (cited.rdw ?? []).filter((r) => r.license?.startsWith(prefix)).length;
  if (rdwAs('Public domain') + rdwAs('CC0') !== total('rdw')) {
    broken.push('an RDW reference is recorded as neither public domain nor CC0');
  }

  // Each capture group is one figure; `values` gives what it should say.
  const claims = [
    {
      what: 'image totals',
      pattern: /(\d+) images carry a credit: (\d+) photographs and (\d+) manufacturer logos/d,
      values: [content.images.length, photos.length, logos.length],
    },
    {
      what: 'images per source',
      pattern:
        /(\d+) come from Wikimedia Commons and (\d+) from Flickr \(found through Openverse\)/d,
      values: [bySource.commons, bySource.flickr],
    },
    {
      what: 'photograph total',
      pattern: /\*\*Photographs \((\d+)\)\*\*/d,
      values: [photos.length],
    },
    {
      what: 'logo totals',
      pattern: /\*\*Manufacturer logos \((\d+)\)\*\* \((\d+) SVG and (\d+) WebP\)/d,
      values: [
        logos.length,
        logos.filter((l) => l.format === 'svg').length,
        logos.filter((l) => l.format === 'webp').length,
      ],
    },
    {
      what: 'Wikipedia references',
      pattern: /\((\d+) entries in `src\/data\/references\.json`\)/d,
      values: [total('wikipedia')],
    },
    {
      what: 'fueleconomy.gov references',
      pattern: /fueleconomy\.gov\]\([^)]*\) \| vehicle data \((\d+ references?)\)/d,
      values: [references(total('epa'))],
    },
    {
      what: 'NHTSA references',
      pattern: /vPIC\]\([^)]*\) \| vehicle data \((\d+ references?)\)/d,
      values: [references(total('nhtsa'))],
    },
    {
      what: 'Natural Resources Canada references',
      pattern: /open\.canada\.ca\]\([^)]*\) \| vehicle data \((\d+ references?)\)/d,
      values: [references(total('nrcan'))],
    },
    {
      what: 'RDW references',
      pattern: /opendata\.rdw\.nl\]\([^)]*\) \| vehicle data \((\d+ references?)\)/d,
      values: [references(total('rdw'))],
    },
    {
      what: 'RDW licences',
      pattern: /(\d+) recorded as public domain and (\d+) as CC0/d,
      values: [rdwAs('Public domain'), rdwAs('CC0')],
    },
  ];

  for (const [license, label] of Object.entries(LICENSE_ROWS)) {
    const used = photos.filter((p) => p.license === license);
    const row = UNVERSIONED.has(license)
      ? new RegExp(`^\\| ${label} \\| (\\d+) \\|`, 'md')
      : new RegExp(`^\\| ${label}((?: \\([^)\\n]*\\))?) \\| (\\d+) \\|`, 'md');
    if (!row.test(text) && used.length === 0 && !STANDING_ROWS.includes(license)) continue;
    claims.push({
      what: `${label} photographs`,
      pattern: row,
      values: UNVERSIONED.has(license) ? [used.length] : [breakdown(used), used.length],
    });
  }

  const edits = [];
  const counted = [];
  for (const { what, pattern, values } of claims) {
    const found = pattern.exec(text);
    if (!found) {
      broken.push(`cannot find the sentence or table row for ${what}`);
      continue;
    }
    counted.push(found.indices[0]);
    values.forEach((value, i) => {
      const said = found[i + 1];
      if (said === String(value)) return;
      stale.push(`${what}: says "${said.trim()}", the content has "${String(value).trim()}"`);
      edits.push([...found.indices[i + 1], String(value)]);
    });
  }

  // A figure added to these two sections without a count here would drift unseen.
  const from = text.indexOf('## Data and services');
  const to = text.indexOf('## License texts');
  if (from === -1 || to === -1) {
    broken.push('cannot find the "Data and services" to "License texts" sections');
  } else {
    let rest = text.slice(from, to);
    for (const [start, end] of [...counted].sort((a, b) => b[0] - a[0])) {
      if (start >= from && end <= to) rest = rest.slice(0, start - from) + rest.slice(end - from);
    }
    rest = rest.replace(/\]\([^)]*\)/g, ']').replace(/CC BY(-SA)? \d\.\d|CC0/g, '');
    for (const line of rest.split('\n').filter((l) => /\d/.test(l))) {
      broken.push(`a figure nothing counts: "${line.trim().slice(0, 90)}"`);
    }
  }

  let fixed = text;
  for (const [start, end, value] of edits.sort((a, b) => b[0] - a[0])) {
    fixed = fixed.slice(0, start) + value + fixed.slice(end);
  }
  return { text: fixed, stale, broken };
}

function main(args) {
  const flag = args.indexOf('--root');
  const root =
    flag === -1
      ? fileURLToPath(new URL('../..', import.meta.url))
      : path.resolve(args[flag + 1] ?? '.');
  const file = path.join(root, NOTICE);
  const before = readFileSync(file, 'utf8');
  const { text, stale, broken } = checkNotice(before, readContent(root));

  if (args.includes('--write')) {
    if (text !== before) writeFileSync(file, text);
    for (const line of stale) console.log(`[check:notice] rewrote ${line}`);
  } else {
    for (const line of stale) console.error(`[check:notice] ${line}`);
    if (stale.length > 0) {
      console.error('[check:notice] to correct the figures: npm run check:notice -- --write');
    }
  }
  for (const line of broken) console.error(`[check:notice] ${line}`);

  if (broken.length > 0 || (stale.length > 0 && !args.includes('--write'))) {
    console.error(`[check:notice] failed: ${NOTICE} does not match the content.`);
    process.exitCode = 1;
  } else {
    console.log(`[check:notice] passed: ${NOTICE} matches the content.`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
