#!/usr/bin/env node
/**
 * Image pipeline: Wikipedia article → licensed, measured files on disk.
 * Wikimedia Commons is the first source. Openverse (`lib/openverse.mjs`) is the
 * second, for what Commons lacks; its ids are written `ov:<id>` and work with
 * `sheet`, `licence` and `download` like a Commons title.
 *
 *   node scripts/data/commons.mjs find     "Toyota Prius (XW20)"
 *   node scripts/data/commons.mjs licence  "File:2nd Toyota Prius.jpg"
 *   node scripts/data/commons.mjs sheet <name> "File:A.jpg" "File:B.jpg" …   # triage grid
 *   node scripts/data/commons.mjs download "File:2nd Toyota Prius.jpg" toyota-prius-xw20 hero
 *   node scripts/data/commons.mjs openverse "Lada Vesta" [--all]
 *   node scripts/data/commons.mjs download ov:<id> lada-vesta-2015 gallery-1
 *
 * Every rule encoded here is a Phase 10 mistake made once already:
 *
 *  - **`iiurlwidth` returns the nearest standard thumbnail size, not the width
 *    you ask for.** All twelve authored image dimensions were wrong because
 *    they were computed from the request. `download` measures the bytes it
 *    wrote and prints those, so the JSON can never disagree with the file.
 *  - **Category listings do not recurse**, and P373 often resolves to the
 *    nameplate category rather than the generation. `find` looks in the
 *    subcategories too.
 *  - **An image used in an article is not necessarily on Commons.** Local
 *    en.wikipedia uploads are usually non-free. Anything without Commons
 *    licence metadata is reported as unusable rather than quietly skipped.
 *  - **Wikimedia rate-limits.** Downloads go through the throttled client.
 */
import { spawn } from 'node:child_process';
import { createWriteStream, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

import { get, getJson, withQuery } from './lib/http.mjs';
import { confirmLicence, imageById, request, search } from './lib/openverse.mjs';

// Resolved from this module, not from cwd, so a sheet lands in the repo
// wherever the command was run from.
const ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const CAPS = JSON.parse(readFileSync(path.join(ROOT, 'src', 'data', 'image-caps.json'), 'utf8'));
const EN = 'https://en.wikipedia.org/w/api.php';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const WIKIDATA = 'https://www.wikidata.org/w/api.php';

const stripHtml = (html) =>
  (html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The Commons licence string mapped onto the schema's `licenseType` enum. */
export function licenseTypeFor(shortName) {
  const name = (shortName ?? '').toLowerCase();
  if (name.includes('cc0') || name.includes('zero')) return 'cc0';
  if (name.includes('public domain') || name.includes('pd-')) return 'public-domain';
  if (name.includes('cc by-sa')) return 'cc-by-sa';
  if (name.includes('cc by-nd')) return 'cc-by-nd';
  if (name.includes('cc by-nc')) return 'cc-by-nc';
  if (name.includes('cc by')) return 'cc-by';
  if (name.includes('gfdl')) return 'gfdl';
  return null;
}

/** Images an article actually uses — curated and generation-correct. */
export async function articleImages(title) {
  const data = await getJson(
    withQuery(EN, {
      action: 'query',
      prop: 'images',
      titles: title,
      imlimit: '500',
      format: 'json',
      formatversion: '2',
    }),
  );
  const page = data.query?.pages?.[0];
  return (page?.images ?? []).map((i) => i.title).filter((t) => /\.(jpe?g|png)$/i.test(t));
}

export async function wikidataId(title) {
  const data = await getJson(
    withQuery(EN, {
      action: 'query',
      prop: 'pageprops',
      titles: title,
      format: 'json',
      formatversion: '2',
    }),
  );
  return data.query?.pages?.[0]?.pageprops?.wikibase_item ?? null;
}

export async function commonsCategory(qid) {
  if (!qid) return null;
  const data = await getJson(
    withQuery(WIKIDATA, { action: 'wbgetclaims', entity: qid, property: 'P373', format: 'json' }),
  );
  return data.claims?.P373?.[0]?.mainsnak?.datavalue?.value ?? null;
}

export async function categoryMembers(category, type) {
  const data = await getJson(
    withQuery(COMMONS, {
      action: 'query',
      list: 'categorymembers',
      cmtitle: `Category:${category}`,
      cmtype: type,
      cmlimit: '200',
      format: 'json',
      formatversion: '2',
    }),
  );
  return (data.query?.categorymembers ?? []).map((m) => m.title);
}

/** Licence and size metadata for a batch of Commons files. */
/**
 * Commons titles carry the `File:` namespace, and a title without it resolves
 * to nothing — which the API reports identically to a file that genuinely does
 * not exist. The first free-model trial spent thirty-five of its eighty
 * requests retrying `FiatLogo1921.jpg`, `Fiat logo 1899.png` and a dozen other
 * inventions, because "is not on Commons" was the only thing it was told.
 * Normalise instead: the namespace is a syntax detail, not a judgement.
 */
export const asFileTitle = (title) =>
  /^file:/i.test(String(title).trim()) ? String(title).trim() : `File:${String(title).trim()}`;

export async function fileMetadata(titles) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 20) {
    const chunk = titles.slice(i, i + 20);
    const data = await getJson(
      withQuery(COMMONS, {
        action: 'query',
        titles: chunk.join('|'),
        prop: 'imageinfo',
        iiprop: 'url|size|extmetadata',
        iiurlwidth: '1600',
        format: 'json',
        formatversion: '2',
      }),
    );
    for (const page of data.query?.pages ?? []) {
      const info = page.imageinfo?.[0];
      if (!info) {
        // No imageinfo at all means the file is not on Commons — almost always
        // a local, non-free upload. Report it; never silently drop it.
        out.set(page.title, { onCommons: false });
        continue;
      }
      const meta = info.extmetadata ?? {};
      const shortName = meta.LicenseShortName?.value ?? null;
      out.set(page.title, {
        onCommons: true,
        originalUrl: info.url,
        thumbUrl: info.thumburl,
        originalWidth: info.width,
        originalHeight: info.height,
        licenseShortName: shortName,
        licenseType: licenseTypeFor(shortName),
        licenseUrl: meta.LicenseUrl?.value ?? null,
        author: stripHtml(meta.Artist?.value),
        description: stripHtml(meta.ImageDescription?.value),
        restrictions: meta.Restrictions?.value ?? null,
        // encodeURIComponent would escape the namespace colon into %3A, which
        // works but makes every credit URL in the content files unreadable.
        pageUrl: `https://commons.wikimedia.org/wiki/${page.title.replace(/ /g, '_').replace(/[?&#]/g, encodeURIComponent)}`,
      });
    }
  }
  return out;
}

/** Reads real pixel dimensions out of a JPEG or PNG already on disk. */
export async function measure(file) {
  const data = await readFile(file);
  if (data[0] === 0x89 && data[1] === 0x50) {
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  }
  let i = 2;
  while (i < data.length - 9) {
    if (data[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = data[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: data.readUInt16BE(i + 5), width: data.readUInt16BE(i + 7) };
    }
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    i += 2 + data.readUInt16BE(i + 2);
  }
  return null;
}

async function cmdFind(title) {
  const qid = await wikidataId(title);
  const category = await commonsCategory(qid);
  console.log(`article  : ${title}`);
  console.log(`wikidata : ${qid ?? '(none)'}`);
  console.log(`P373     : ${category ?? '(none)'}\n`);

  const fromArticle = await articleImages(title);
  console.log(`— images used in the article (${fromArticle.length}) — curated, prefer these`);
  const meta = await fileMetadata(fromArticle);
  for (const file of fromArticle) {
    const m = meta.get(file);
    if (!m?.onCommons) {
      console.log(`  ✗ NOT ON COMMONS (likely non-free, do not use): ${file}`);
      continue;
    }
    const type = m.licenseType ?? `UNMAPPED (${m.licenseShortName})`;
    console.log(`  ${type.padEnd(15)} ${m.originalWidth}x${m.originalHeight}  ${file}`);
    console.log(`      author: ${m.author || '(none recorded)'}`);
  }

  if (category) {
    const direct = await categoryMembers(category, 'file');
    console.log(`\n— Commons category "${category}": ${direct.length} direct file(s)`);
    if (direct.length < 30) {
      const subs = await categoryMembers(category, 'subcat');
      console.log(
        `  few direct files — ${subs.length} subcategor(ies), the photographs are usually here:`,
      );
      for (const sub of subs.slice(0, 25)) console.log(`    ${sub}`);
      console.log('  (list one with: commons.mjs cat "Category name without prefix")');
    }
  }
  console.log('\nNothing usable on Commons? Try: commons.mjs openverse "<make model>"');
}

async function cmdCat(category) {
  const files = await categoryMembers(category, 'file');
  console.log(`${files.length} file(s) in Category:${category}`);
  for (const f of files.slice(0, 60)) console.log('  ', f);
}

/** `ov:<id>` → the id; null for a Commons title. */
function openverseId(raw) {
  const text = String(raw).trim();
  if (!/^ov:/i.test(text)) return null;
  const id = text.slice(3);
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error(`"${text}" is not an Openverse id: copy one that \`openverse\` listed`);
  }
  return id;
}

/** The record plus what the photo's own page says today. */
async function openversePhoto(id) {
  const record = await imageById(id);
  const photo = await confirmLicence(record);
  if (photo.licenseUrl.replace(/\/$/, '') !== record.license_url?.replace(/\/$/, '')) {
    console.error(
      `NOTE: Openverse tags this "${record.license} ${record.license_version}" but the page says "${photo.licenseName}". The page wins.`,
    );
  }
  return photo;
}

async function cmdOpenverse(args) {
  const all = args.includes('--all');
  const words = args.filter((a) => a !== '--all').join(' ');
  if (!words) throw new Error('usage: commons.mjs openverse "<make model>" [--all]');

  const results = await search(words, all ? { perCreator: Infinity, limit: 30 } : {});
  if (results.length === 0) {
    console.log(`0 results for "${words}". The search ran and matched nothing: try fewer words.`);
    return;
  }
  console.log(
    `${results.length} candidate(s) from Openverse for "${words}" (Flickr; licences as tagged, ` +
      'download confirms them)\n',
  );
  for (const r of results) {
    console.log(`  ov:${r.id}  ${r.license} ${r.license_version}  ${r.width}x${r.height}`);
    console.log(`      ${r.creator} | ${r.title}`);
  }
  console.log(
    '\nLook before choosing: commons.mjs sheet <name> ov:<id> ov:<id> …' +
      (all ? '' : '\nAt most 3 per uploader are listed; --all lifts that.'),
  );
}

async function cmdLicence(rawFile) {
  const id = openverseId(rawFile);
  if (id) {
    console.log(JSON.stringify(await openversePhoto(id), null, 2));
    return;
  }
  const file = asFileTitle(rawFile);
  const meta = await fileMetadata([file]);
  console.log(JSON.stringify(meta.get(file) ?? { onCommons: false }, null, 2));
}

/**
 * Byte and pixel caps, by filename. `hero.webp` is the hero; everything else is
 * gallery. It is a rule rather than a field so nobody has to remember to set
 * one.
 */
function capsFor(basename) {
  return /^hero\./i.test(basename)
    ? { maxBytes: CAPS.heroMaxBytes, maxPx: CAPS.heroMaxPixels }
    : { maxBytes: CAPS.galleryMaxBytes, maxPx: CAPS.galleryMaxPixels };
}

/**
 * Encode `source` to WebP at `destination`, under that filename's caps.
 *
 * Markey stored Commons originals verbatim until now, at a 414 kB mean. Tier 1
 * alone would have been 1.65 GB against GitHub Pages' 1 GB soft limit; at these
 * caps the same corpus is ~0.37 GB. `lib/webp.py` searches quality downward and
 * only resizes when quality alone cannot reach the cap.
 */
async function encodeToWebp(source, destination, basename) {
  const { maxBytes, maxPx } = capsFor(basename);
  const out = await runPython('webp.py', [
    source,
    destination,
    '--max-px',
    String(maxPx),
    '--max-bytes',
    String(maxBytes),
  ]);
  return JSON.parse(out);
}

/**
 * Fetch `source` with `fetcher` and put it where the car or the marque expects
 * it. Returns what was written, measured from the bytes.
 *
 * A vector is stored as fetched; a photograph is re-encoded to WebP under a
 * byte cap.
 */
async function store(source, fetcher, carSlug, basename) {
  const extension = path.extname(new URL(source).pathname).toLowerCase().replace('.jpeg', '.jpg');
  const isVector = extension === '.svg';

  /*
   * Brand logos do not live beside car photographs — they are
   * `public/images/brands/<brand>.<ext>`, one flat file per marque. Without a
   * form for that, every agent downloads the logo into the car folder and
   * either leaves it there or has to move it by hand; the first free-model
   * trial left a Fiat roundel at `public/images/cars/fiat/brand.png`.
   */
  // Raster always lands as .webp whatever the source served, because that is
  // what gets written; a vector keeps the extension of the URL actually fetched.
  const storedExtension = isVector ? extension : '.webp';

  const brand = /^brand:(.+)$/.exec(carSlug);
  const destination = brand
    ? path.join('public', 'images', 'brands', `${brand[1]}${storedExtension}`)
    : path.join('public', 'images', 'cars', carSlug, `${basename}${storedExtension}`);
  await mkdir(path.dirname(destination), { recursive: true });

  /*
   * The basename is a filename, and a second download under the same one used
   * to overwrite the first in silence. The first free-model trial run did
   * exactly that — three `gallery` downloads, one surviving file, two authored
   * `imageRef`s pointing at a picture of something else. Refuse instead.
   */
  const existing = await stat(destination).catch(() => null);
  if (existing) {
    throw new Error(
      `${destination} already exists (${Math.round(existing.size / 1024)} kB). ` +
        'The last argument is a filename, not a folder — use hero, gallery-1, gallery-2… ' +
        'Delete the file first if you really meant to replace it.',
    );
  }

  const response = await fetcher(source);

  /*
   * Markey stored Commons originals verbatim until Round 21, at a 414 kB mean —
   * Tier 1 alone would have been 1.65 GB against a 1 GB Pages soft limit. SVG is
   * exempt because it is already the smallest correct form for a wordmark and
   * Pillow cannot rasterise it anyway.
   */
  let webpResult = null;
  if (isVector) {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(destination));
  } else {
    const temp = `${destination}.download`;
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temp));
    try {
      webpResult = await encodeToWebp(temp, destination, path.basename(destination));
    } finally {
      await rm(temp, { force: true });
    }
  }

  // The whole point: measure what was written, never trust the requested width.
  // `measure()` only parses JPEG/PNG headers; every raster download is written
  // as WebP, so its real dimensions come straight from the Pillow encoder that
  // just wrote it instead.
  const size = webpResult
    ? { width: webpResult.width, height: webpResult.height }
    : await measure(destination);
  const bytes = (await stat(destination)).size;
  return { destination, size, bytes, brand: Boolean(brand) };
}

/** Says what was written on stderr and prints the ready `imageRef` on stdout. */
function report({ destination, size, bytes }, licenceName, credit) {
  const imageRef = {
    src: `/${destination.replace(/\\/g, '/').replace(/^public\//, '')}`,
    alt: 'TODO — describe what is visible, for a reader who cannot see it',
    // Omitted rather than nulled when unmeasurable: `measure` reads WebP, JPEG
    // and PNG headers, so an SVG has no pixel size, and the schema takes an
    // absent width over a null one. Printing `null` handed an author a field
    // that fails validation.
    ...(size ? { width: size.width, height: size.height } : {}),
    caption: 'TODO',
    credit,
  };
  const measured = size ? `${size.width}x${size.height}` : 'vector (no pixel size)';
  console.error(
    `wrote ${destination}  ${measured}  ${Math.round(bytes / 1024)} kB  ${licenceName}`,
  );
  console.log(JSON.stringify(imageRef, null, 2));
}

async function cmdDownloadOpenverse(id, carSlug, basename) {
  if (carSlug.startsWith('brand:')) {
    throw new Error('marque logos come from Commons, not Openverse');
  }
  const photo = await openversePhoto(id);
  const saved = await store(photo.fileUrl, request, carSlug, basename);
  report(saved, photo.licenseName, {
    author: photo.author,
    title: photo.title,
    sourceUrl: photo.sourceUrl,
    licenseType: photo.licenseType,
    licenseVersion: photo.licenseVersion,
    licenseUrl: photo.licenseUrl,
  });
}

async function cmdDownload(rawFile, carSlug, basename) {
  const id = openverseId(rawFile);
  if (id) return cmdDownloadOpenverse(id, carSlug, basename);

  const file = asFileTitle(rawFile);
  const meta = (await fileMetadata([file])).get(file);
  if (!meta?.onCommons) {
    throw new Error(
      `${file} is not on Commons — do not use it. If you guessed this filename, ` +
        'stop guessing: run `commons.mjs find "<Article title>"` and download only a file it listed.',
    );
  }
  if (!meta.licenseType)
    throw new Error(
      `${file}: licence "${meta.licenseShortName}" is not in the schema enum — resolve by hand.`,
    );

  /*
   * A vector original must be fetched as the original.
   *
   * Commons' `imageinfo` returns a *rasterised PNG* as `thumburl` for an SVG
   * file, so always preferring the thumbnail wrote PNG bytes into a `.svg`
   * filename — the bytes were right, the extension lied, and nothing checked.
   * The first Phase 12 agent found this on the Ford roundel. Take the original
   * for vectors, the thumbnail for photographs; `store` derives the extension
   * from the URL actually fetched rather than from the Commons file title.
   */
  const source = /\.svg$/i.test(file) ? meta.originalUrl : (meta.thumbUrl ?? meta.originalUrl);
  const saved = await store(source, (url) => get(url, { timeoutMs: 120000 }), carSlug, basename);

  if (saved.brand) {
    // The Commons licence describes the file's copyright. A marque badge is
    // used here on trademark nominative fair use, which is a different basis
    // with different obligations, and the schema requires the honest one.
    console.error(
      `NOTE: this is a brand mark. Set licenseType 'trademark-nominative-use' with a licenseNote, ` +
        `not '${meta.licenseType}': only licences on the approved list are accepted.`,
    );
  }
  report(saved, meta.licenseShortName, {
    author: meta.author || undefined,
    title: file,
    sourceUrl: meta.pageUrl,
    licenseType: meta.licenseType,
    ...(meta.licenseShortName?.match(/(\d\.\d)/)
      ? { licenseVersion: meta.licenseShortName.match(/(\d\.\d)/)[1] }
      : {}),
    ...(meta.licenseUrl ? { licenseUrl: meta.licenseUrl } : {}),
  });
}

/**
 * `sheet <name> "File:A.jpg" "File:B.jpg" …` — one numbered grid, for triage.
 *
 * has you choose from what `find` listed, and choosing means looking.
 * Opening three to five candidates at 1600 px each in order to reject most of
 * them is the expensive way to do that. One small sheet is a single
 * read, and side by side is a better comparison than one after another.
 *
 * Writes to `.cache/sheets/`, which is gitignored — a sheet is scratch for
 * choosing, never an asset. **Triage only**: the tiles cannot show a watermark,
 * a registration plate, or whether that is the facelift, so `download` the
 * finalist and look at it properly before using it.
 *
 * Pillow rather than `sharp`, for the reason in `lib/sheet.py`.
 */
function runPython(scriptName, args, stdin = null) {
  return new Promise((resolve, reject) => {
    const script = path.join(ROOT, 'scripts', 'data', 'lib', scriptName);
    // `python`, not `python3`: this is a Windows-first repo.
    const child = spawn('python', [script, ...args], {
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) =>
      reject(
        new Error(
          `could not run python (${e.message}). The sheet needs Python with Pillow; it is authoring-time only and no part of the build or CI depends on it.`,
        ),
      ),
    );
    child.on('close', (code) =>
      code === 0 ? resolve(out.trim()) : reject(new Error(err.trim() || `python exited ${code}`)),
    );
    child.stdin.on('error', () => {});
    if (stdin !== null) child.stdin.end(stdin, 'utf8');
    else child.stdin.end();
  });
}

const [command, ...args] = process.argv.slice(2);
try {
  async function cmdSheet(name, titles) {
    if (!name || titles.length === 0) {
      throw new Error('usage: commons.mjs sheet <name> "File:A.jpg" "File:B.jpg" …');
    }
    const meta = await fileMetadata(titles.filter((t) => !openverseId(t)).map(asFileTitle));
    const tiles = [];
    const failed = [];
    for (const [i, raw] of titles.entries()) {
      const id = openverseId(raw);
      const title = id ? raw : asFileTitle(raw);
      const label = String(i + 1).padStart(2, '0');
      try {
        let url;
        if (id) {
          url = (await imageById(id)).url;
        } else {
          const info = meta.get(title);
          url = info?.thumbUrl ?? info?.originalUrl;
          if (!url) {
            failed.push(`  ${label}  ${title} — not on Commons`);
            continue;
          }
        }
        const response = await (id ? request(url) : get(url));
        tiles.push({ label, bytes: Buffer.from(await response.arrayBuffer()) });
        console.log(`  ${label}  ${title}`);
      } catch (error) {
        failed.push(`  ${label}  ${title} — ${error.message}`);
      }
    }
    if (failed.length) {
      console.log('\ncould not fetch:');
      for (const line of failed) console.log(line);
    }
    if (tiles.length === 0) throw new Error('nothing could be fetched; no sheet written');

    const out = path.join(ROOT, '.cache', 'sheets', `${name}.webp`);
    await mkdir(path.dirname(out), { recursive: true });
    const job = JSON.stringify({
      out,
      tiles: tiles.map(({ label, bytes }) => ({ label, bytes_b64: bytes.toString('base64') })),
    });
    const result = JSON.parse(await runPython('sheet.py', [], job));
    for (const skip of result.skipped) console.log(`  skipped ${skip}`);
    console.log(
      `\n${result.drawn} candidate(s): ${path.relative(ROOT, out)}\n` +
        'Read the sheet, pick the number worth having, then `download` that one and ' +
        'look at it properly — the sheet is triage and cannot show a watermark, a ' +
        'plate, or which facelift it is.',
    );
  }

  if (command === 'find') await cmdFind(args[0]);
  else if (command === 'cat') await cmdCat(args[0]);
  else if (command === 'openverse') await cmdOpenverse(args);
  else if (command === 'licence' || command === 'license') await cmdLicence(args[0]);
  else if (command === 'sheet') await cmdSheet(args[0], args.slice(1));
  else if (command === 'download') await cmdDownload(args[0], args[1], args[2] ?? 'hero');
  else {
    console.error(
      'usage: commons.mjs find "Article" | openverse "<make model>" [--all] | sheet <name> "File:A.jpg" ov:<id> … | cat "Category" | licence "File:X.jpg"|ov:<id> | download "File:X.jpg"|ov:<id> <car-slug> <basename>  (basename is a filename: hero, gallery-1, gallery-2; for a marque logo pass brand:<brand-id> as the slug)',
    );
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`error: ${error.message}`);
  process.exitCode = 1;
}
