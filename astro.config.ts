// @ts-check
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import svelte from '@astrojs/svelte';
import tailwindcss from '@tailwindcss/vite';

import integrity from './src/integrations/integrity.ts';
import responsiveImages from './src/integrations/responsive-images.ts';
import rehypeCrosslink from './src/integrations/rehype-crosslink.ts';
import rehypeCitations from './src/integrations/rehype-citations.ts';

/*
 * Cloud save ids (public by design, never secrets): from `.env` locally, from the GitHub
 * repository variables in CI (`.github/workflows/deploy.yml`). The browser code reads them as
 * `PUBLIC_` copies; a missing id hides that provider's button.
 */
const ENV_FILE = new URL('./.env', import.meta.url);
const LOCAL_ENV = existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, 'utf8')) : {};
for (const name of ['GOOGLE_CLIENT_ID', 'DROPBOX_APP_KEY']) {
  const value = process.env[name] || LOCAL_ENV[name];
  if (value) process.env[`PUBLIC_${name}`] = value;
}

/**
 * While the site lives on the github.io subdomain, `site` is the
 * user domain and `base` is the repo name. Moving to a custom domain later is
 * a two-line change here and nothing else, because every internal link is
 * built through a shared href() helper rather than hardcoded.
 */
export const SITE = 'https://kiarashfa.github.io';
export const BASE = '/Markey';

/**
 * Paths kept out of the sitemap.
 *
 * These are the pages that carry the visitor's own state (the garage, and the profile that is
 * also where Dropbox returns). They are `noindex`
 * in the document head and they are **not** disallowed in `robots.txt`, which
 * is the whole point: a blocked page is never fetched, so the `noindex` on it
 * is never read, and it can sit in the index as "fetched but not indexed"
 * forever. Excluding them here removes the invitation without removing the
 * instruction.
 *
 * Exported so `check-site.mjs` asserts against this list rather than a second
 * copy of it that could drift.
 */
export const NOINDEX_PATHS = ['/garage/', '/user/'];

const CONTENT_ROOT = fileURLToPath(new URL('./src/content', import.meta.url));
const REFERENCES_PATH = fileURLToPath(new URL('./src/data/references.json', import.meta.url));

// https://astro.build/config
export default defineConfig({
  site: SITE,
  base: BASE,
  // Canonical URLs always end in a slash.
  trailingSlash: 'always',
  // GitHub Pages cannot run a server; static is the only valid output.
  output: 'static',
  // `integrity` first: the build must stop on bad content
  // before anything else has spent time on it.
  integrations: [
    integrity(),
    mdx(),
    svelte(),
    sitemap({
      filter: (page) => !NOINDEX_PATHS.some((path) => new URL(page).pathname === `${BASE}${path}`),
    }),
    responsiveImages(),
  ],
  markdown: {
    /**
     * Internal link density without manual upkeep, and the
     * numbered citations. Both are derived from the content files rather than
     * typed, so they survive a rename.
     *
     * Configured through `unified({...})` rather than the top-level
     * `markdown.rehypePlugins`, which Astro 7 deprecates and warns about on
     * every dev-server start. `@astrojs/mdx` extends this config by default,
     * which is why it is set once here and not twice.
     */
    processor: unified({
      rehypePlugins: [
        // Citations first: their `[@key]` tokens must be turned into links
        // before anything else walks the prose looking for text to rewrite.
        [rehypeCitations, { referencesPath: REFERENCES_PATH }],
        [rehypeCrosslink, { contentRoot: CONTENT_ROOT, base: BASE }],
      ],
    }),
  },
  vite: {
    // Tailwind v4 is a Vite plugin, not an Astro integration.
    plugins: [tailwindcss()],
  },
});
