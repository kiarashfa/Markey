/**
 * `/profile-photos.json`: the photos the profile picture dialog offers, one list of cars with
 * the pictures each one has. Built from the same content the pages render from.
 *
 * Only photos under a licence that allows reuse with credit are listed (public domain, CC0, CC BY,
 * CC BY-SA, OGL, Licence Ouverte): a profile picture is a cropped copy kept in the visitor's own
 * save, so photos used here by fair use or a press grant, or under a no-derivatives or
 * non-commercial licence, are left out. The credit travels with each photo so the dialog can show
 * it.
 */
import type { APIRoute } from 'astro';

import { getCars } from '../lib/content/entries.ts';
import { carHref, imageSrc } from '../lib/content/href.ts';
import { derivativeOf } from '../lib/content/srcset.ts';
import type { ImageRef } from '../schemas/primitives.ts';

export const prerender = true;

const REUSABLE = new Set(['cc0', 'public-domain', 'cc-by', 'cc-by-sa', 'ogl', 'licence-ouverte']);
const LABEL: Record<string, string> = {
  cc0: 'CC0',
  'public-domain': 'Public domain',
  'cc-by': 'CC BY',
  'cc-by-sa': 'CC BY-SA',
  ogl: 'Open Government Licence',
  'licence-ouverte': 'Licence Ouverte',
};
const MAX_PER_ENTRY = 4;

/**
 * The five cars the dialog shows first, before anyone searches. Chosen by the owner for how
 * their first photo looks in a round crop (the list is not alphabetical on purpose). An id with no
 * reusable photo is skipped, so the list can be edited freely.
 */
export const PROFILE_PICKS = [
  'ford-model-t-1908',
  'laferrari-2013',
  'volkswagen-beetle-1938',
  'mercedes-benz-sls-amg-2010',
  'mini-1959',
];

const creditOf = ({ credit }: ImageRef): string => {
  const licence = `${LABEL[credit.licenseType] ?? credit.licenseType}${
    credit.licenseVersion && /^cc-/.test(credit.licenseType) ? ` ${credit.licenseVersion}` : ''
  }`;
  return credit.author ? `${credit.author}, ${licence}` : licence;
};

export const GET: APIRoute = async () => {
  const cars = await getCars();
  const entries = cars
    .map((car) => {
      const images = [car.data.hero, ...car.data.gallery].filter(
        (image): image is ImageRef => !!image && REUSABLE.has(image.credit.licenseType),
      );
      return {
        id: car.id,
        name: car.data.name,
        url: carHref(car.id),
        photos: images.slice(0, MAX_PER_ENTRY).map((image) => {
          const url = imageSrc(image.src);
          const wide = (image.width ?? 0) > 1000 && /\.webp$/i.test(url);
          return {
            src: url,
            thumb: wide ? derivativeOf(url) : url,
            alt: image.alt,
            credit: creditOf(image),
          };
        }),
      };
    })
    .filter((entry) => entry.photos.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));

  const known = new Set(entries.map((entry) => entry.id));
  const featured = PROFILE_PICKS.filter((id) => known.has(id));

  return new Response(JSON.stringify({ version: 2, featured, entries }), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};
