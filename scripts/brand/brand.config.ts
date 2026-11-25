import type { BrandConfig } from './brand.ts';

/**
 * Social card of Markey: the one image used for link previews and for the GitHub social preview.
 * Edit the values below and run `npm run brand`; the layout itself is in brand.ts.
 * Paths are relative to the folder that holds `public/`.
 */
export default {
  name: 'Markey',
  // The wordmark as HTML. The families are the ones listed in `fonts`; an accent letter is a coloured span.
  wordmark: `<span style="font-family:BarlowSC;font-weight:700">Markey</span>`,
  wordmarkSize: 150,
  // One short creative line, specific to this project.
  line: 'Every car, every figure, sourced.',
  background: '#0c1015',
  // Accent: rules, diamonds, first glow and most lights. Secondary: second glow and some lights.
  primary: '#3b8fe0',
  secondary: '#e8553a',
  // The icon tile shown on the card.
  icon: 'public/icon-512.png',
  bodyFont: 'Barlow',
  fonts: [
    {
      family: 'BarlowSC',
      file: 'scripts/brand/fonts/barlow-semi-condensed-700-normal.woff',
      weight: 700,
    },
    { family: 'Barlow', file: 'scripts/brand/fonts/barlow-500-normal.woff', weight: 500 },
  ],
  output: 'public/og-image.jpg',
} satisfies BrandConfig;
